import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "@kerpetensh/harness-kit";
import { runKerpeten } from "../../src/app/app-utils.ts";
import { FindingFingerprint } from "../../src/layer/finding/FindingFingerprint.ts";
import { commit, sh, tempRepo, write } from "../capability/git/git-utils.ts";
import { fakeCli, fakeGitHub, GITHUB_ORIGIN, gitHub, pullJson } from "../capability/platform/platform-utils.ts";
import { component } from "../harnesses/harnesses-utils.ts";
import { mockClient, mockReviewer, promptText, readKnown, savedFindings, submittedVerdict } from "../test-utils.ts";
import { contractProblems } from "../workflow/run-record/run-record-utils.ts";

const TOKEN = "kpt_secret-token";

const CONFIG = `models:
  reviewer: { provider: anthropic, model: some-reviewer }
  judge: { provider: anthropic, model: some-judge }
`;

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

const DIV = "export const div = (x: number, y: number) => x / y;";

const PRINT = (await component(FindingFingerprint, [FindingFingerprint])).of("src/a.ts", "bug", [DIV]);

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kerpeten-cli-record-"));

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

  return dir;
}

const NO_MEMORY = { status: 200, body: { known: [], truncated: false } };

/** `requests` holds the run records it got, `contexts` what it was asked for the known findings. */
function backend(status: number, memory: { readonly status: number; readonly body: unknown } = NO_MEMORY) {
  const requests: { authorization: string | null; body: string }[] = [];
  const contexts: unknown[] = [];

  const made = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      if (new URL(request.url).pathname === "/v1/context") {
        contexts.push(await request.json());

        return Response.json(memory.body, { status: memory.status });
      }

      requests.push({ authorization: request.headers.get("authorization"), body: await request.text() });

      return Response.json({ code: "invalid_payload" }, { status });
    },
  });

  cleanups.push(() => void made.stop(true));

  return { url: `http://127.0.0.1:${made.port}`, requests, contexts };
}

async function review(
  argv: readonly string[],
  env: Record<string, string> = {},
  script: Parameters<typeof mockReviewer>[0] = savedFindings([finding]),
) {
  const dir = tempRepo("kerpeten-cli-record-repo-");
  const bin = tempDir();
  const home = tempDir();
  const out: string[] = [];
  const err: string[] = [];
  const reviewer = mockReviewer(script);
  const judge = mockClient(JUDGED);
  let created = 0;

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  sh(dir, ["remote", "add", "origin", GITHUB_ORIGIN]);
  write(dir, { "src/a.ts": "export const a = 1;\n", ".kerpeten.yml": CONFIG });

  const base = commit(dir, "base");

  sh(dir, ["checkout", "-q", "-b", "feature", base]);
  write(dir, { "src/a.ts": `export const a = 1;\n${DIV}\n` });

  const head = commit(dir, "add div");

  fakeGitHub(bin, { pull: pullJson({ headSha: head, baseSha: base }) });
  fakeCli(bin, "glab", {});

  const code = await runKerpeten(
    {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: { ANTHROPIC_API_KEY: "sk-test", HOME: home, ...env, PATH: `${bin}:${process.env.PATH ?? ""}` },
      cwd: dir,
      createClient: () => (created++ === 0 ? reviewer.client : judge.client),
    },
    argv,
  );

  const runs = join(home, ".config", "kerpeten", "runs");
  const files = existsSync(runs) ? readdirSync(runs).map((name) => join(runs, name)) : [];

  return {
    code,
    base,
    head,
    files,
    out: out.join("\n"),
    err: err.join("\n"),
    comments: gitHub(bin).lineComments.length,
    judgeCalls: judge.calls.length,
    reviewerPrompts: reviewer.calls.map((call) => promptText(call)),
    prompts: [...reviewer.calls, ...judge.calls].map((call) => promptText(call)).join("\n"),
    status: sh(dir, ["status", "--porcelain"]),
  };
}

const REVIEW = ["review", "--mr", "12"];

function reported(err: string): string[] {
  return err.split("\n").filter((line) => line.startsWith("kerpeten review: "));
}

describe("the record of a review that writes its comments", () => {
  test("is kept in the user's config directory, also without a backend, and fits the contract", async () => {
    const result = await review(REVIEW);

    expect(result.code).toBe(ExitCode.OK);
    expect(result.files).toHaveLength(1);
    expect(reported(result.err)).toEqual([]);
    expect(result.err).toContain('"run record not sent" command=review');

    const [file = ""] = result.files;
    const record = JSON.parse(readFileSync(file, "utf8"));

    expect(file).toEndWith(`/${record.run_id}.json`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(contractProblems(record)).toEqual([]);

    expect(record).toMatchObject({
      identity: { platform: { kind: "github", host: "github.com" }, mr: 12 },
      base_sha: result.base,
      head_sha: result.head,
      review_scope: "full",
      partial: false,
      prompt_versions: { reviewer: "normal-v1", judge: "v19" },
      findings: [{ title: "Division by zero", action: "inline", comment_ref: "github:review_comment/9002" }],
    });

    expect(record.usage.map((entry: { role: string }) => entry.role)).toContain("judge");
    expect(result.status).toBe("");
  });

  test("goes to the backend as it was kept, with a token that no log line and no model sees", async () => {
    const { url, requests } = backend(201);
    const result = await review(REVIEW, { KERPETEN_BACKEND_URL: url, KERPETEN_BACKEND_TOKEN: TOKEN });

    expect(result.code).toBe(ExitCode.OK);
    expect(requests).toEqual([{ authorization: `Bearer ${TOKEN}`, body: readFileSync(result.files[0] ?? "", "utf8") }]);
    expect(result.err).toContain(`"run record sent" command=review`);
    expect(`${result.out}\n${result.err}\n${result.prompts}`).not.toContain(TOKEN);
  });

  test("stays in its file when the backend refuses it: one line says why and the review ends as before", async () => {
    const { url } = backend(400);
    const result = await review(REVIEW, { KERPETEN_BACKEND_URL: url, KERPETEN_BACKEND_TOKEN: TOKEN });

    expect(result.code).toBe(ExitCode.OK);
    expect(result.comments).toBe(1);
    expect(result.files).toHaveLength(1);

    expect(reported(result.err)).toEqual([
      expect.stringMatching(
        /^kerpeten review: the run record \S+ was not sent to the backend: HTTP 400: invalid_payload$/,
      ),
    ]);
  });

  test("is still sent when it cannot be kept", async () => {
    const { url, requests } = backend(201);
    const blocked = join(tempDir(), "file");

    writeFileSync(blocked, "");

    const env = { KERPETEN_BACKEND_URL: url, KERPETEN_BACKEND_TOKEN: TOKEN, XDG_CONFIG_HOME: blocked };
    const unkept = await review(REVIEW, env);

    expect(unkept.code).toBe(ExitCode.OK);
    expect(requests).toHaveLength(1);
    expect(reported(unkept.err)).toEqual([expect.stringContaining("the run record was not written to a file: ")]);
  });

  test("is not made for a dry run", async () => {
    const { url, requests } = backend(201);

    const result = await review([...REVIEW, "--dry-run"], {
      KERPETEN_BACKEND_URL: url,
      KERPETEN_BACKEND_TOKEN: TOKEN,
    });

    expect(result.code).toBe(ExitCode.OK);
    expect(result.files).toEqual([]);
    expect(requests).toEqual([]);
  });
});

describe("the known findings of the project", () => {
  const remembered = {
    fingerprint: PRINT,
    title: "Division by zero",
    file: "src/a.ts",
    reason: "the form refuses 0",
    marked_by: "ada",
    marked_at: "2026-12-01T10:00:00.000Z",
    source: { mr: 7 },
  };

  const elsewhere = { ...remembered, fingerprint: "e".repeat(64), title: "Not in this change", file: "src/old.ts" };

  const reworded = { ...finding, start_line: 1, end_line: 1, title: "The quotient can be Infinity" };

  function env(url: string) {
    return { KERPETEN_BACKEND_URL: url, KERPETEN_BACKEND_TOKEN: TOKEN };
  }

  test("reach the reviewer for the changed files, and the same finding is neither judged nor written", async () => {
    const { url, contexts, requests } = backend(201, {
      status: 200,
      body: { known: [remembered, elsewhere], truncated: false },
    });

    const result = await review(REVIEW, env(url), [readKnown("src/a.ts"), ...savedFindings([finding])]);

    expect(result.code).toBe(ExitCode.OK);

    expect(contexts).toEqual([
      {
        identity: { platform: { kind: "github", host: "github.com" }, project: { id: "4242" }, mr: 12 },
        changed_files: ["src/a.ts"],
      },
    ]);

    expect(result.reviewerPrompts[0]).toContain("- src/a.ts: 1");
    expect(result.reviewerPrompts[1]).toContain("Division by zero (marked as not a defect: the form refuses 0)");
    expect(result.prompts).not.toContain("Not in this change");
    expect(result.judgeCalls).toBe(0);
    expect(result.comments).toBe(0);
    expect(result.out).toContain("  not judged, action suppressed_known, known from an earlier merge request");

    const [stored] = JSON.parse(requests[0]?.body ?? "").findings;

    expect(stored).toMatchObject({ action: "suppressed_known", fingerprint: PRINT });
    expect(stored).not.toHaveProperty("comment_ref");
  });

  test("have to be read before the reviewer writes another finding on the file", async () => {
    const { url } = backend(201, { status: 200, body: { known: [remembered], truncated: false } });
    const once = await review(REVIEW, env(url), savedFindings([reworded]));

    expect(once.comments).toBe(0);
    expect(once.err).toContain("refused=1");
    expect(once.reviewerPrompts[1]).toContain("the form refuses 0");
  });

  test("are read for a dry run too, and not without a backend or a merge request", async () => {
    const { url, contexts } = backend(201, { status: 200, body: { known: [remembered], truncated: false } });
    const dry = await review([...REVIEW, "--dry-run"], env(url), [readKnown("src/a.ts"), ...savedFindings([finding])]);

    expect(contexts).toHaveLength(1);
    expect(dry.out).toContain("action suppressed_known");

    await review(["review", "--dry-run", "--base", "HEAD~1"], env(url));

    const without = await review(REVIEW);

    expect(contexts).toHaveLength(1);
    expect(without.comments).toBe(1);
    expect(without.out).not.toContain("known findings: ");
  });

  test("that cannot be read stop the review before any model is called: its result would not reach the backend", async () => {
    const failing = backend(201, { status: 403, body: { code: "forbidden" } });
    const refused = await review(REVIEW, env(failing.url));

    expect(refused.code).toBe(ExitCode.FAILED);
    expect(refused.reviewerPrompts).toEqual([]);
    expect(refused.comments).toBe(0);
    expect(refused.files).toEqual([]);
    expect(failing.requests).toEqual([]);

    expect(reported(refused.err)).toEqual([
      `kerpeten review: the backend at ${failing.url} cannot be used, so the review did not start and no model was called: HTTP 403: forbidden; check its address and token and run again, or unset both to review without a backend`,
    ]);

    const odd = await review(REVIEW, env(backend(201, { status: 200, body: { known: [{ title: 1 }] } }).url));

    expect(odd.reviewerPrompts).toEqual([]);
    expect(odd.err).toContain("the answer is no list of known findings");

    const half = await review(REVIEW, { KERPETEN_BACKEND_URL: failing.url });

    expect(half.code).toBe(ExitCode.USAGE);
    expect(half.reviewerPrompts).toEqual([]);
    expect(half.err).toContain("KERPETEN_BACKEND_URL is set without KERPETEN_BACKEND_TOKEN; set both or none");
  });

  test("that the backend cut are used, and the output says that there are more", async () => {
    const { url } = backend(201, { status: 200, body: { known: [elsewhere], truncated: true } });
    const cut = await review([...REVIEW, "--json"], env(url));

    expect(cut.comments).toBe(1);

    expect(JSON.parse(cut.out).known_findings_problem).toBe("the backend gave only the first 1; the project has more");
  });
});
