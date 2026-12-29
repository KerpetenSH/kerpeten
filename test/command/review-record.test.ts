import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "@kerpetensh/harness-kit";
import { runKerpeten } from "../../src/app/app-utils.ts";
import { commit, sh, tempRepo, write } from "../capability/git/git-utils.ts";
import { fakeCli, fakeGitHub, GITHUB_ORIGIN, gitHub, pullJson } from "../capability/platform/platform-utils.ts";
import { mockClient, mockReviewer, promptText, savedFindings, submittedVerdict } from "../test-utils.ts";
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

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kerpeten-cli-record-"));

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

  return dir;
}

function backend(status: number) {
  const requests: { authorization: string | null; body: string }[] = [];

  const made = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      requests.push({ authorization: request.headers.get("authorization"), body: await request.text() });

      return Response.json({ code: "invalid_payload" }, { status });
    },
  });

  cleanups.push(() => void made.stop(true));

  return { url: `http://127.0.0.1:${made.port}`, requests };
}

async function review(argv: readonly string[], env: Record<string, string> = {}, config = CONFIG) {
  const dir = tempRepo("kerpeten-cli-record-repo-");
  const bin = tempDir();
  const home = tempDir();
  const out: string[] = [];
  const err: string[] = [];
  const reviewer = mockReviewer(savedFindings([finding]));
  const judge = mockClient(JUDGED);
  let created = 0;

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  sh(dir, ["remote", "add", "origin", GITHUB_ORIGIN]);
  write(dir, { "src/a.ts": "export const a = 1;\n", ".kerpeten.yml": config });

  const base = commit(dir, "base");

  sh(dir, ["checkout", "-q", "-b", "feature", base]);
  write(dir, { "src/a.ts": "export const a = 1;\nexport const div = (x: number, y: number) => x / y;\n" });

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

  test("is still sent when it cannot be kept, and half a backend setting is said", async () => {
    const { url, requests } = backend(201);
    const blocked = join(tempDir(), "file");

    writeFileSync(blocked, "");

    const env = { KERPETEN_BACKEND_URL: url, KERPETEN_BACKEND_TOKEN: TOKEN, XDG_CONFIG_HOME: blocked };
    const unkept = await review(REVIEW, env);

    expect(unkept.code).toBe(ExitCode.OK);
    expect(requests).toHaveLength(1);
    expect(reported(unkept.err)).toEqual([expect.stringContaining("the run record was not written to a file: ")]);

    const half = await review(REVIEW, { KERPETEN_BACKEND_URL: url });

    expect(half.code).toBe(ExitCode.OK);
    expect(requests).toHaveLength(1);

    expect(reported(half.err)).toEqual([
      "kerpeten review: the run record was not sent to the backend: KERPETEN_BACKEND_URL is set without KERPETEN_BACKEND_TOKEN; set both or none",
    ]);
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
