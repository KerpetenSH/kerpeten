import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runKerpeten } from "../../src/app/app-utils.ts";
import { commit, sh, tempRepo, write } from "../capability/git/git-utils.ts";
import { fakeCli, fakeGitHub, GITHUB_ORIGIN, gitHub, pullJson } from "../capability/platform/platform-utils.ts";
import { mockClient, mockReviewer, promptText, savedFindings, submittedVerdict } from "../test-utils.ts";

export const TOKEN = "kpt_secret-token";

export const CONFIG = `models:
  reviewer: { provider: anthropic, model: some-reviewer }
  judge: { provider: anthropic, model: some-judge }
`;

export const finding = {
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

export const DIV = "export const div = (x: number, y: number) => x / y;";

const cleanups: (() => void)[] = [];

export function cleanUp(): void {
  for (const cleanup of cleanups.splice(0)) cleanup();
}

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kerpeten-cli-record-"));

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

  return dir;
}

const NO_MEMORY = { status: 200, body: { known: [], truncated: false } };

const NO_SETTINGS = { config: {}, enforcement_mode: "allow_repo_override", locked_paths: [], skills: [] };

/**
 * `requests` holds the run records it got, `contexts` what it was asked for the known findings and `asked` every other
 * path; `gives` are its answers to those paths.
 */
export function backend(
  status: number,
  memory: { readonly status: number; readonly body: unknown } = NO_MEMORY,
  gives: Readonly<Record<string, unknown>> = {},
) {
  const asked: { path: string; body: string }[] = [];
  const answers: Readonly<Record<string, unknown>> = { "/v1/review-bundle": NO_SETTINGS, ...gives };
  const requests: { authorization: string | null; body: string }[] = [];
  const contexts: unknown[] = [];

  const made = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const { pathname } = new URL(request.url);

      if (pathname in answers) {
        asked.push({ path: pathname, body: await request.text() });

        return Response.json(answers[pathname]);
      }

      if (pathname === "/v1/context") {
        contexts.push(await request.json());

        return Response.json(memory.body, { status: memory.status });
      }

      requests.push({ authorization: request.headers.get("authorization"), body: await request.text() });

      return Response.json({ code: "invalid_payload" }, { status });
    },
  });

  cleanups.push(() => void made.stop(true));

  return { url: `http://127.0.0.1:${made.port}`, requests, contexts, asked };
}

export async function review(
  argv: readonly string[],
  env: Record<string, string> = {},
  script: Parameters<typeof mockReviewer>[0] = savedFindings([finding]),
  committed: Readonly<Record<string, string | undefined>> = {},
  changed: Readonly<Record<string, string>> = {},
) {
  const dir = tempRepo("kerpeten-cli-record-repo-");
  const bin = tempDir();
  const home = tempDir();
  const out: string[] = [];
  const err: string[] = [];
  const reviewer = mockReviewer(script);
  const judge = mockClient(JUDGED);
  const models: string[] = [];
  let created = 0;

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  sh(dir, ["remote", "add", "origin", GITHUB_ORIGIN]);

  const tracked = Object.entries({ ".kerpeten.yml": CONFIG, ...committed });

  write(dir, {
    "src/a.ts": "export const a = 1;\n",
    ...Object.fromEntries(tracked.flatMap(([path, text]) => (text === undefined ? [] : [[path, text]]))),
  });

  const base = commit(dir, "base");

  sh(dir, ["checkout", "-q", "-b", "feature", base]);
  write(dir, { "src/a.ts": `export const a = 1;\n${DIV}\n`, ...changed });

  const head = commit(dir, "add div");

  fakeGitHub(bin, { pull: pullJson({ headSha: head, baseSha: base }) });
  fakeCli(bin, "glab", {});

  const code = await runKerpeten(
    {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: { ANTHROPIC_API_KEY: "sk-test", HOME: home, ...env, PATH: `${bin}:${process.env.PATH ?? ""}` },
      cwd: dir,
      createClient: (options) => {
        models.push(options.model);

        return created++ === 0 ? reviewer.client : judge.client;
      },
    },
    argv,
  );

  const runs = join(home, ".config", "kerpeten", "runs");
  const files = existsSync(runs) ? readdirSync(runs).map((name) => join(runs, name)) : [];

  return {
    code,
    dir,
    bin,
    base,
    head,
    files,
    out: out.join("\n"),
    err: err.join("\n"),
    comments: gitHub(bin).lineComments.length,
    models,
    judgeCalls: judge.calls.length,
    reviewerPrompts: reviewer.calls.map((call) => promptText(call)),
    prompts: [...reviewer.calls, ...judge.calls].map((call) => promptText(call)).join("\n"),
    status: sh(dir, ["status", "--porcelain"]),
  };
}

export const REVIEW = ["review", "--mr", "12"];

export function reported(err: string): string[] {
  return err.split("\n").filter((line) => line.startsWith("kerpeten review: "));
}
