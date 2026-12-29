import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "@kerpetensh/harness-kit";
import { runKerpeten } from "../../src/app/app-utils.ts";
import { findingCommentMarker } from "../../src/layer/comment/comment-utils.ts";
import { sh, tempRepo } from "../capability/git/git-utils.ts";
import { FakeGitHub } from "../capability/platform/FakeGitHub.ts";
import {
  awardOnGitLab,
  endOnGitHub,
  endOnGitLab,
  fakeCli,
  fakeGitHub,
  fakeGitLab,
  GITHUB_ORIGIN,
  GITLAB_ORIGIN,
  gitHub,
  position,
  replyOnGitHub,
  replyOnGitLab,
  SHA_A,
  SHA_B,
  thumbsDownOnGitHub,
} from "../capability/platform/platform-utils.ts";
import type { FakeLineComment } from "../capability/platform/types/fake-github.ts";

const TOKEN = "kpt_secret-token";

const BEFORE = "one\nconst div = x / y;\nconst mul = x * y;\nconst sub = x - y;\n";

const PRINTS = { div: "1".repeat(64), mul: "2".repeat(64), sub: "3".repeat(64), summary: "4".repeat(64) };

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

  return dir;
}

function body(title: string, line: number, print: string): string {
  return `**${title}**\n\nwhy\n${findingCommentMarker(SHA_A, "src/a.ts", line, line, print).line()}`;
}

function comment(id: number, text: string, line: number): FakeLineComment {
  return {
    id,
    pull_request_review_id: 1,
    user: { login: "kerpeten" },
    body: text,
    path: "src/a.ts",
    subject_type: "line",
    side: "RIGHT",
    start_side: null,
    line,
    start_line: null,
    original_line: line,
    original_start_line: null,
    commit_id: SHA_A,
    original_commit_id: SHA_A,
    created_at: FakeGitHub.NOW,
  };
}

const COMMENTS = [
  comment(101, body("Division by zero", 2, PRINTS.div), 2),
  comment(102, body("Overflow", 3, PRINTS.mul), 3),
  comment(103, body("Negative", 4, PRINTS.sub), 4),
];

const SUMMARY = {
  fingerprint: PRINTS.summary,
  comment_ref: "github:issue_comment/9",
  action: "summary",
  file: "src/gone.ts",
  start_line: 1,
  end_line: 1,
  head_sha: SHA_A,
  title: "In the summary",
};

function pendingOf(...numbers: readonly number[]) {
  return numbers.map((mr) => ({
    identity: { platform: { kind: "github", host: "github.com" }, project: { id: "4242" }, mr },
    last_run_at: "2026-12-01T10:00:00.000Z",
    last_head_sha: SHA_A,
    posted: [SUMMARY],
  }));
}

/** Gives one merge request a page, so the pages have to be followed. */
function backend(pending: ReturnType<typeof pendingOf>, status = 201) {
  const closings: Record<string, unknown>[] = [];
  const queries: string[] = [];

  const made = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const url = new URL(request.url);

      if (request.headers.get("authorization") !== `Bearer ${TOKEN}`) return new Response("", { status: 401 });

      if (url.pathname === "/v1/pending-closings") {
        const at = Number(url.searchParams.get("cursor") ?? 0);

        queries.push(url.search);

        return Response.json({
          items: pending.slice(at, at + 1),
          ...(at + 1 < pending.length ? { next_cursor: String(at + 1) } : {}),
        });
      }

      if (`${request.method} ${url.pathname}` !== "POST /v1/closings") return new Response("", { status: 404 });

      closings.push((await request.json()) as Record<string, unknown>);

      return Response.json({ status: "created" }, { status });
    },
  });

  cleanups.push(() => void made.stop(true));

  return { url: `http://127.0.0.1:${made.port}`, closings, queries };
}

async function run(argv: readonly string[], bin: string, url: string | undefined, origin = GITHUB_ORIGIN) {
  const dir = tempRepo("kerpeten-cli-collect-repo-");
  const out: string[] = [];
  const err: string[] = [];

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  sh(dir, ["remote", "add", "origin", origin]);

  const code = await runKerpeten(
    {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: {
        HOME: bin,
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        ...(url === undefined ? {} : { KERPETEN_BACKEND_URL: url, KERPETEN_BACKEND_TOKEN: TOKEN }),
      },
      cwd: dir,
      now: () => Date.UTC(2026, 11, 2),
    },
    ["collect", ...argv],
  );

  return { code, out, err: err.join("\n"), reported: err.filter((line) => line.startsWith("kerpeten collect: ")) };
}

function onGitHub(comments: readonly FakeLineComment[] = COMMENTS): string {
  const bin = tempDir("kerpeten-cli-collect-");

  fakeGitHub(bin, { lineComments: comments });
  fakeCli(bin, "glab", {});

  return bin;
}

const AFTER = {
  [`${SHA_A}:src/a.ts`]: BEFORE,
  [`${SHA_A}:src/gone.ts`]: "text\n",
  [`${SHA_B}:src/a.ts`]: "zero\none\nconst div = x / y;\nconst mul = safe(x, y);\nconst sub = x - y;\n",
};

describe("kerpeten collect on GitHub", () => {
  test("sends what became of every finding of a merged pull request", async () => {
    const bin = onGitHub();
    const { url, closings, queries } = backend(pendingOf(12));

    thumbsDownOnGitHub(bin, 101, "ada");
    replyOnGitHub(bin, 101, "the form refuses 0", "ada");
    thumbsDownOnGitHub(bin, 102, "ada");
    endOnGitHub(bin, SHA_B, { files: AFTER, resolved: [101, 103] });

    const result = await run(["--pending"], bin, url);

    expect(result.reported).toEqual([]);
    expect(result.code).toBe(ExitCode.OK);
    expect(result.out).toEqual(["#12 merged, findings: 3 fixed, 1 turned down, 0 without an answer"]);
    expect(queries).toEqual(["?platform_kind=github&platform_host=github.com&project_id=4242"]);

    const signals = (resolved: boolean, thumbs_down: boolean, lines_changed: boolean) => ({
      resolved,
      thumbs_down,
      lines_changed,
    });

    expect(closings).toEqual([
      {
        identity: { platform: { kind: "github", host: "github.com" }, project: { id: "4242" }, mr: 12 },
        merged: true,
        closed_at: "2026-12-01T12:00:00.000Z",
        final_head_sha: SHA_B,
        collected_at: "2026-12-02T00:00:00.000Z",
        harness_version: expect.any(String),
        threads: [
          {
            fingerprint: PRINTS.div,
            comment_ref: "github:review_comment/101",
            outcome: "known",
            signals: signals(true, true, false),
          },
          {
            fingerprint: PRINTS.mul,
            comment_ref: "github:review_comment/102",
            outcome: "fixed",
            signals: signals(false, true, true),
          },
          {
            fingerprint: PRINTS.sub,
            comment_ref: "github:review_comment/103",
            outcome: "fixed",
            signals: signals(true, false, false),
          },
          {
            fingerprint: PRINTS.summary,
            comment_ref: "github:issue_comment/9",
            outcome: "fixed",
            signals: signals(false, false, true),
          },
        ],
        known: [
          {
            fingerprint: PRINTS.div,
            title: "Division by zero",
            file: "src/a.ts",
            reason: "the form refuses 0",
            marked_by: "ada",
            marked_at: "2026-11-28T10:00:00.000Z",
          },
        ],
      },
    ]);
  });

  test("a commit GitHub no longer has says nothing about the lines, so the 👎 counts", async () => {
    const bin = onGitHub([COMMENTS[0] as FakeLineComment]);
    const { url, closings } = backend([]);

    thumbsDownOnGitHub(bin, 101, "ada");
    endOnGitHub(bin, SHA_B, { files: { [`${SHA_B}:src/a.ts`]: "other\n" }, resolved: [] }, false);

    const result = await run(["--mr", "12"], bin, url);

    expect(result.code).toBe(ExitCode.OK);

    expect(result.out).toEqual(["#12 closed without a merge, findings: 0 fixed, 1 turned down, 0 without an answer"]);

    expect(closings[0]).toMatchObject({ merged: false, threads: [{ outcome: "known" }] });
    expect(result.err).toContain("the backend does not wait for this merge request");
  });

  test("skips an open one, follows every page, and says when there is nothing", async () => {
    const bin = onGitHub();
    const open = backend(pendingOf(12, 13));
    const result = await run(["--pending"], bin, open.url);

    expect(result.code).toBe(ExitCode.FAILED);
    expect(result.out).toEqual(["#12 still open, nothing to collect yet"]);
    expect(result.reported).toEqual([expect.stringMatching(/#13 not collected: .*it is pull request 12$/)]);
    expect(open.closings).toEqual([]);
    expect(open.queries).toHaveLength(2);

    expect((await run(["--pending"], bin, backend([]).url)).out).toEqual(["no merge request to collect"]);
  });

  test("a read that misses something sends nothing: the reason is said, and the command ends with 1", async () => {
    const bin = onGitHub();
    const { url, closings } = backend(pendingOf(12));
    const threads = FakeGitHub.refusal(502, "Bad Gateway");

    endOnGitHub(bin, SHA_B, { files: AFTER, resolved: [], threads });

    const unread = await run(["--pending"], bin, url);

    expect(unread.code).toBe(ExitCode.FAILED);
    expect(unread.reported).toEqual([expect.stringContaining("#12 not collected: the threads of pull request 12: ")]);
    expect(unread.reported[0]).toContain("HTTP 502");

    endOnGitHub(bin, SHA_B, { files: AFTER, resolved: [] });
    thumbsDownOnGitHub(bin, 101, "ada");

    const state = gitHub(bin);

    writeFileSync(
      join(bin, FakeGitHub.STATE_FILE),
      JSON.stringify({ ...state, rules: { reactions: FakeGitHub.refusal(502, "Bad Gateway") } }),
    );

    expect((await run(["--pending"], bin, url)).reported[0]).toContain("github:review_comment/101");
    expect(closings).toEqual([]);
  });

  test("a record the backend refuses is said and fails the command", async () => {
    const bin = onGitHub();

    endOnGitHub(bin, SHA_B, { files: AFTER, resolved: [] });

    const result = await run(["--mr", "12"], bin, backend(pendingOf(12), 422).url);

    expect(result.code).toBe(ExitCode.FAILED);
    expect(result.reported).toEqual([expect.stringContaining("the backend did not take the record: HTTP 422")]);
  });

  test("without a backend, or with a wrong choice of merge requests, it is a usage error", async () => {
    const bin = onGitHub();

    const none = await run(["--pending"], bin, undefined);

    expect(none.code).toBe(ExitCode.USAGE);
    expect(none.reported[0]).toContain("no backend is set");

    for (const argv of [[], ["--pending", "--mr", "12"], ["--mr", "0"]]) {
      expect((await run(argv, bin, "http://127.0.0.1:1")).code).toBe(ExitCode.USAGE);
    }

    expect(gitHub(bin).calls).toEqual([]);
  });
});

describe("kerpeten collect on GitLab", () => {
  test("reads the resolved mark, the 👎 and the files of a merged merge request", async () => {
    const bin = tempDir("kerpeten-cli-collect-");
    const { url, closings, queries } = backend([]);

    const discussion = (id: number, text: string, line: number) => ({
      id: String(id).padStart(40, "0"),
      individual_note: false,
      notes: [
        {
          id,
          type: "DiffNote" as const,
          body: text,
          author: { id: 1, username: "kerpeten" },
          created_at: "2026-11-28T10:00:00.000Z",
          system: false,
          noteable_type: "MergeRequest",
          resolvable: true,
          position: position({ new_line: line }),
        },
      ],
    });

    fakeCli(bin, "gh", {});

    fakeGitLab(bin, {
      discussions: [
        discussion(201, body("Division by zero", 2, PRINTS.div), 2),
        discussion(202, body("Overflow", 3, PRINTS.mul), 3),
        discussion(203, body("Negative", 4, PRINTS.sub), 4),
      ],
    });

    awardOnGitLab(bin, 201, "bob");
    replyOnGitLab(bin, 201, "known, stays", "bob");
    endOnGitLab(bin, SHA_B, { files: AFTER, resolved: [203] });

    const result = await run(["--mr", "12"], bin, url, GITLAB_ORIGIN);

    expect(result.reported).toEqual([]);
    expect(result.code).toBe(ExitCode.OK);
    expect(queries).toEqual(["?platform_kind=gitlab&platform_host=gitlab.com&project_id=4242"]);

    expect(closings).toMatchObject([
      {
        closed_at: "2026-12-01T12:00:00.000Z",
        threads: [
          { fingerprint: PRINTS.div, outcome: "known" },
          { fingerprint: PRINTS.mul, outcome: "fixed", signals: { lines_changed: true } },
          { fingerprint: PRINTS.sub, outcome: "fixed", signals: { resolved: true, lines_changed: false } },
        ],
        known: [{ fingerprint: PRINTS.div, reason: "known, stays", marked_by: "bob" }],
      },
    ]);
  });
});
