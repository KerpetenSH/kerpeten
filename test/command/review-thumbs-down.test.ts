import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "@kerpetensh/harness-kit";
import { runKerpeten } from "../../src/app/app-utils.ts";
import { FindingFingerprint } from "../../src/layer/finding/FindingFingerprint.ts";
import { commit, sh, tempRepo, write } from "../capability/git/git-utils.ts";
import { FakeGitHub } from "../capability/platform/FakeGitHub.ts";
import { FakeGitLab } from "../capability/platform/FakeGitLab.ts";
import {
  awardOnGitLab,
  fakeCli,
  fakeGitHub,
  fakeGitLab,
  GITHUB_ORIGIN,
  GITLAB_ORIGIN,
  gitHub,
  gitLab,
  gitLabNotes,
  mergeRequestJson,
  pullJson,
  replyOnGitHub,
  replyOnGitLab,
  thumbsDownOnGitHub,
} from "../capability/platform/platform-utils.ts";
import type { CliName } from "../capability/platform/types/platform.ts";
import { component } from "../harnesses/harnesses-utils.ts";
import { mockClient, mockReviewer, promptText, readKnown, savedFindings, submittedVerdict } from "../test-utils.ts";

const KIMI_URL = "https://api.kimi.com/coding/v1";

const ENV = { KERPETEN_TRUSTED_ENDPOINTS: `KIMI_API_KEY=${KIMI_URL}`, KIMI_API_KEY: "sk-test-secret-value-123" };

const CONFIG = `models:
  reviewer: { provider: anthropic, model: k3.1-pro, base_url: "${KIMI_URL}", api_key_env: KIMI_API_KEY, max_output_tokens: 3000 }
  judge: { provider: anthropic, model: k3.1-judge, base_url: "${KIMI_URL}", api_key_env: KIMI_API_KEY, max_output_tokens: 2000 }
`;

const DIV = "export const div = (x: number, y: number) => x / y;";

const PRINT = (await component(FindingFingerprint, [FindingFingerprint])).of("src/a.ts", "bug", [DIV]);

const finding = {
  file: "src/a.ts",
  start_line: 2,
  end_line: 2,
  category: "bug",
  title: "Division by zero",
  body: "y can be 0",
  fix: "Throw when y is 0.",
  evidence: [{ location: "src/a.ts:2", note: "no guard" }],
};

const JUDGED = submittedVerdict({
  impact: "broken_core",
  trigger: "normal",
  fix_effort: "easy",
  verdict: "verified",
  origin: "introduced",
  rationale: "y is never checked",
  evidence: [{ location: "src/a.ts:2" }],
});

const REASON = "the caller checks y before it calls div";

const KNOWN_LINE = `- known: src/a.ts: Division by zero (marked as not a defect: ${REASON})`;

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repo(origin: string): { dir: string; base: string; head: string } {
  const dir = tempRepo("kerpeten-cli-thumbs-repo-");

  dirs.push(dir);
  sh(dir, ["remote", "add", "origin", origin]);
  write(dir, { "src/a.ts": "export const a = 1;\n", ".kerpeten.yml": CONFIG });

  const base = commit(dir, "base");

  sh(dir, ["checkout", "-q", "-b", "feature", base]);
  write(dir, { "src/a.ts": `export const a = 1;\n${DIV}\n` });

  return { dir, base, head: commit(dir, "add div") };
}

function fakes(cli: CliName, head: string, base: string): string {
  const bin = mkdtempSync(join(tmpdir(), "kerpeten-cli-thumbs-"));

  dirs.push(bin);

  if (cli === "gh") {
    fakeGitHub(bin, { pull: pullJson({ headSha: head, baseSha: base }) });
    fakeCli(bin, "glab", {});
  } else {
    fakeGitLab(bin, {
      mergeRequest: mergeRequestJson({ sha: head, baseSha: base }),
      diffs: [{ diff: `@@ -1 +1,2 @@\n export const a = 1;\n+${DIV}\n` }],
    });

    fakeCli(bin, "gh", {});
  }

  return bin;
}

async function run(cwd: string, bin: string, argv: string[], known = false) {
  const out: string[] = [];
  const err: string[] = [];
  const reviewerMock = mockReviewer([...(known ? [readKnown("src/a.ts")] : []), ...savedFindings([finding])]);
  const judgeMock = mockClient(JUDGED);
  let created = 0;

  const code = await runKerpeten(
    {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: { ...ENV, HOME: bin, PATH: `${bin}:${process.env.PATH ?? ""}` },
      cwd,
      now: () => 0,
      createClient: () => (created++ === 0 ? reviewerMock.client : judgeMock.client),
    },
    argv,
  );

  return {
    code,
    out: out.join("\n"),
    err: err.join("\n"),
    prompt: reviewerMock.calls[0] === undefined ? "" : promptText(reviewerMock.calls[known ? 1 : 0]),
    judgeCalls: judgeMock.calls.length,
  };
}

function plan(known: number, duplicate: number): string {
  return `comment plan: 0 line comments, 0 in the summary, ${duplicate} already written, ${known} known from a thumbs-down, 0 stored`;
}

function githubLineComments(bin: string): number {
  return gitHub(bin).lineComments.filter((comment) => comment.in_reply_to_id === undefined).length;
}

function gitlabLineNotes(bin: string): number {
  return gitLabNotes(bin).filter((note) => note.type === "DiffNote" && note.author.username === FakeGitLab.USER).length;
}

describe("kerpeten review --mr: a 👎 on a line comment of Kerpeten on GitHub", () => {
  test("makes its finding known in the next run: suppressed_known, not written, not judged, and the reviewer gets it with the replies as reason", async () => {
    const { dir, base, head } = repo(GITHUB_ORIGIN);
    const bin = fakes("gh", head, base);
    const first = await run(dir, bin, ["review", "--mr", "12"]);

    expect(first.code).toBe(ExitCode.OK);
    expect(gitHub(bin).lineComments[0]?.body).toEndWith(`fingerprint=${PRINT} -->`);

    thumbsDownOnGitHub(bin, 9002, "bob");
    replyOnGitHub(bin, 9002, REASON, "bob");
    replyOnGitHub(bin, 9002, "and the form refuses 0", "ada");

    const second = await run(dir, bin, ["review", "--mr", "12", "--full"], true);

    expect(second.code).toBe(ExitCode.OK);
    expect(second.out).toContain(plan(1, 0));

    expect(second.out).toContain("  not judged, action suppressed_known, comment_ref github:review_comment/9002");

    expect(second.judgeCalls).toBe(0);
    expect(second.err).toContain('"known findings" command=review part=1/1 files=1 lists_given=1 refused=0');
    expect(second.prompt).toContain(`${KNOWN_LINE.slice(0, -1)} / and the form refuses 0)`);
    expect(githubLineComments(bin)).toBe(1);
    expect(gitHub(bin).conversation[0]?.body).not.toContain("Division by zero");

    expect(gitHub(bin).conversation[0]?.body).toContain(
      "Findings left out because their earlier line comment has a 👎: 1.",
    );

    expect(second.err).toContain('"thumbs-downs read" command=review kerpeten_line=1 with_thumbs_down=1');

    expect(second.err).toContain(
      `"line comment with a thumbs-down" command=review comment=github:review_comment/9002 by=bob at=${FakeGitHub.NOW} reason=true`,
    );

    expect(second.err).toContain('"findings known from a thumbs-down" command=review known=1');

    const json = await run(dir, bin, ["review", "--dry-run", "--mr", "12", "--full", "--json"], true);
    const [known] = JSON.parse(json.out).findings;

    expect(known).toEqual({
      ...finding,
      file: "src/a.ts",
      fingerprint: PRINT,
      action: "suppressed_known",
      comment_ref: "github:review_comment/9002",
    });
  });

  test("a 👎 that is taken back makes the finding not known in the next run: it is already written", async () => {
    const { dir, base, head } = repo(GITHUB_ORIGIN);
    const bin = fakes("gh", head, base);

    await run(dir, bin, ["review", "--mr", "12"]);
    thumbsDownOnGitHub(bin, 9002, "bob");

    expect((await run(dir, bin, ["review", "--dry-run", "--mr", "12", "--full"], true)).out).toContain(plan(1, 0));

    thumbsDownOnGitHub(bin, 9002);

    const again = await run(dir, bin, ["review", "--mr", "12", "--full"]);

    expect(again.out).toContain(plan(0, 1));
    expect(again.out).toContain("action suppressed_duplicate");
    expect(again.prompt).not.toContain("- known:");
    expect(githubLineComments(bin)).toBe(1);
  });

  test("a 👎 that cannot be read lets the run go on: a warning, one line in the output, and the finding counts as written, so no second comment", async () => {
    const { dir, base, head } = repo(GITHUB_ORIGIN);
    const bin = fakes("gh", head, base);

    await run(dir, bin, ["review", "--mr", "12"]);
    thumbsDownOnGitHub(bin, 9002, "bob");

    const state = gitHub(bin);

    writeFileSync(
      join(bin, FakeGitHub.STATE_FILE),
      JSON.stringify({ ...state, rules: { reactions: FakeGitHub.refusal(502, "Bad Gateway") } }),
    );

    const result = await run(dir, bin, ["review", "--mr", "12", "--full"]);

    expect(result.code).toBe(ExitCode.OK);
    expect(result.out).toContain(plan(0, 1));

    expect(result.out.split("\n").filter((line) => line.startsWith("thumbs-downs: "))).toEqual([
      expect.stringContaining(
        "thumbs-downs: the 👎 of 1 of 1 Kerpeten line comments could not be read, so their findings count as already written: github:review_comment/9002: ",
      ),
    ]);

    expect(result.err).toContain('WARN "thumbs-downs not all read" command=review unread=1');
    expect(githubLineComments(bin)).toBe(1);

    const json = await run(dir, bin, ["review", "--dry-run", "--mr", "12", "--full", "--json"]);

    expect(JSON.parse(json.out).thumbs_downs_unread).toStartWith("the 👎 of 1 of 1 Kerpeten line comments");
  });

  test("a 👎 on a comment with a version 1 marker puts it in the list of known findings; the finding is a duplicate by its place", async () => {
    const { dir, base, head } = repo(GITHUB_ORIGIN);
    const bin = fakes("gh", head, base);

    await run(dir, bin, ["review", "--mr", "12"]);

    const state = gitHub(bin);

    const older = state.lineComments.map((comment) => ({
      ...comment,
      body: comment.body.replace(/kerpeten:finding v2 (.*) fingerprint=[0-9a-f]{64} -->/, "kerpeten:finding v1 $1 -->"),
    }));

    writeFileSync(join(bin, FakeGitHub.STATE_FILE), JSON.stringify({ ...state, lineComments: older }));
    thumbsDownOnGitHub(bin, 9002, "bob");
    replyOnGitHub(bin, 9002, REASON, "bob");

    const result = await run(dir, bin, ["review", "--mr", "12", "--full"], true);

    expect(result.out).toContain(plan(0, 1));
    expect(result.prompt).toContain(KNOWN_LINE);
    expect(githubLineComments(bin)).toBe(1);
  });
});

describe("kerpeten review --mr: a 👎 on a line comment of Kerpeten on GitLab", () => {
  test("is read through the award emoji of the note, in any skin tone, and makes the finding known", async () => {
    const { dir, base, head } = repo(GITLAB_ORIGIN);
    const bin = fakes("glab", head, base);
    const first = await run(dir, bin, ["review", "--mr", "12"]);

    expect(first.code).toBe(ExitCode.OK);
    expect(gitLabNotes(bin)[0]?.body).toEndWith(`fingerprint=${PRINT} -->`);

    awardOnGitLab(bin, 3002, "bob", "thumbsdown_tone2");
    replyOnGitLab(bin, 3002, REASON, "bob");

    const second = await run(dir, bin, ["review", "--mr", "12", "--full"], true);

    expect(second.code).toBe(ExitCode.OK);
    expect(second.out).toContain(plan(1, 0));
    expect(second.out).toContain("  not judged, action suppressed_known, comment_ref gitlab:note/3002");
    expect(second.judgeCalls).toBe(0);
    expect(second.prompt).toContain(KNOWN_LINE);
    expect(gitlabLineNotes(bin)).toBe(1);

    expect(gitLab(bin).calls.map((call) => call.args.at(-1))).toContain(
      "projects/acme%2Fshop/merge_requests/12/notes/3002/award_emoji?per_page=100",
    );

    awardOnGitLab(bin, 3002);

    expect((await run(dir, bin, ["review", "--dry-run", "--mr", "12", "--full"])).out).toContain(plan(0, 1));
  });

  test("an award list that cannot be read lets the run go on, and the finding writes no second comment", async () => {
    const { dir, base, head } = repo(GITLAB_ORIGIN);
    const bin = fakes("glab", head, base);

    await run(dir, bin, ["review", "--mr", "12"]);
    awardOnGitLab(bin, 3002, "bob");

    const state = gitLab(bin);

    writeFileSync(
      join(bin, FakeGitLab.STATE_FILE),
      JSON.stringify({ ...state, rules: { awards: FakeGitLab.refusal(500, "Internal Server Error") } }),
    );

    const result = await run(dir, bin, ["review", "--mr", "12", "--full"]);

    expect(result.code).toBe(ExitCode.OK);
    expect(result.out).toContain(plan(0, 1));
    expect(result.out).toContain("thumbs-downs: the 👎 of 1 of 1 Kerpeten line comments could not be read");
    expect(result.err).toContain('WARN "thumbs-downs not all read" command=review unread=1');
    expect(gitlabLineNotes(bin)).toBe(1);
  });
});
