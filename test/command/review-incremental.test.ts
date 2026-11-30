import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "@kerpetensh/harness-kit";
import { KerpetenApp } from "../../src/app/KerpetenApp.ts";
import { commit, sh, tempRepo, write } from "../capability/git/git-utils.ts";
import { FakeGitHub } from "../capability/platform/FakeGitHub.ts";
import {
  fakeCli,
  fakeGitHub,
  GITHUB_ORIGIN,
  gitHub,
  gitHubWrites,
  pullJson,
  pushToGitHub,
} from "../capability/platform/platform-utils.ts";
import type { FakeGitHubRules, FakeIssueComment } from "../capability/platform/types/fake-github.ts";
import { mockClient, promptText } from "../test-utils.ts";

const KEY = "sk-test-secret-value-123";

const KIMI_URL = "https://api.kimi.com/coding/v1";

const ENV = { KERPETEN_TRUSTED_ENDPOINTS: `KIMI_API_KEY=${KIMI_URL}`, KIMI_API_KEY: KEY };

const CONFIG = `models:
  reviewer: { provider: anthropic, model: k3.1-pro, base_url: "${KIMI_URL}", api_key_env: KIMI_API_KEY, max_output_tokens: 3000 }
  judge: { provider: anthropic, model: k3.1-judge, base_url: "${KIMI_URL}", api_key_env: KIMI_API_KEY, max_output_tokens: 2000 }
`;

const GH_READ = ["api", "--method", "GET", "--hostname", "github.com"];

const GH_ALL = [...GH_READ, "--paginate", "--slurp"];

const POST = ["api", "--method", "POST", "--hostname", "github.com"];

const PATCH = ["api", "--method", "PATCH", "--hostname", "github.com"];

const FROM_STDIN = ["--input", "-"];

const PULL = "repos/Acme/Shop/pulls/12";

const CONVERSATION = "repos/Acme/Shop/issues/12/comments";

const READS = [
  [...GH_READ, PULL],
  [...GH_ALL, `${PULL}/comments?per_page=100`],
  [...GH_ALL, `${PULL}/reviews?per_page=100`],
  [...GH_ALL, `${CONVERSATION}?per_page=100`],
];

const ACCOUNT = [...GH_READ, "user"];

const MERGE_REQUEST = "merge request: #12 Add div (open), github github.com, project 4242, tenant default";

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

const later = {
  ...finding,
  file: "src/b.ts",
  start_line: 1,
  end_line: 1,
  title: "Modulo by zero",
  evidence: [{ location: "src/b.ts:1" }],
};

const labels = {
  impact: "broken_core",
  trigger: "normal",
  fix_effort: "easy",
  verdict: "verified",
  origin: "introduced",
  rationale: "y is never checked",
  evidence: [{ location: "src/a.ts:2" }],
};

const REVIEW = [{ text: "done" }, { text: JSON.stringify({ findings: [finding] }) }];

const LATER_REVIEW = [{ text: "done" }, { text: JSON.stringify({ findings: [later] }) }];

const NO_FINDINGS = [{ text: "done" }, { text: JSON.stringify({ findings: [] }) }];

const JUDGED = [{ text: "done" }, { text: JSON.stringify(labels) }];

const NO_MODEL: Parameters<typeof mockClient>[0] = [];

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function short(commitId: string): string {
  return commitId.slice(0, 12);
}

/**
 * A repository on the branch `feature`, one commit after `base` on `main`, whose remote `origin` is on github.com.
 * `extra` adds to the configuration of `base`.
 */
function repo(extra = ""): { dir: string; base: string; head: string } {
  const dir = tempRepo("kerpeten-cli-incremental-repo-");

  dirs.push(dir);
  sh(dir, ["remote", "add", "origin", GITHUB_ORIGIN]);
  write(dir, { "src/a.ts": "export const a = 1;\n", ".kerpeten.yml": `${CONFIG}${extra}` });

  const base = commit(dir, "base");

  sh(dir, ["checkout", "-q", "-b", "feature", base]);
  write(dir, { "src/a.ts": "export const a = 1;\nexport const div = (x: number, y: number) => x / y;\n" });

  return { dir, base, head: commit(dir, "add div") };
}

/**
 * Commits `src/b.ts` with a modulo helper on the branch of `dir` and pushes it to the fake GitHub in `bin`: the pull
 * request is at the new commit from now on. Gives that commit.
 */
function pushModulo(dir: string, bin: string, rules?: FakeGitHubRules): string {
  write(dir, { "src/b.ts": "export const mod = (x: number, y: number) => x % y;\n" });

  const head = commit(dir, "add mod\n\nThe remainder of a division.");

  pushToGitHub(bin, head, rules);

  return head;
}

/**
 * Runs the command in `cwd` with the fake GitHub first on the PATH. With `bin`, the folder of an earlier run, the
 * GitHub of that run is used as that run left it; without it a new one starts with pull request 12 at `head`, with
 * `rules`, with the comments `conversation` in its conversation and with `user` as the account gh is signed in with.
 * `env` adds to the environment of the program. A run whose scripts are left out reviews and judges the one finding
 * of `src/a.ts`.
 */
async function run(
  cwd: string,
  argv: string[],
  options: {
    head?: string;
    base?: string;
    rules?: FakeGitHubRules;
    conversation?: readonly FakeIssueComment[];
    bin?: string;
    script?: Parameters<typeof mockClient>[0];
    judgeScript?: Parameters<typeof mockClient>[0];
    user?: string;
    env?: Readonly<Record<string, string>>;
  } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  let bin = options.bin;
  const reviewerMock = mockClient(options.script ?? REVIEW);
  const judgeMock = mockClient(options.judgeScript ?? JUDGED);
  let created = 0;

  if (bin === undefined) {
    bin = mkdtempSync(join(tmpdir(), "kerpeten-cli-incremental-"));
    dirs.push(bin);

    fakeGitHub(bin, {
      pull: pullJson({
        ...(options.head === undefined ? {} : { headSha: options.head }),
        ...(options.base === undefined ? {} : { baseSha: options.base }),
      }),
      ...(options.rules === undefined ? {} : { rules: options.rules }),
      ...(options.conversation === undefined ? {} : { conversation: options.conversation }),
      ...(options.user === undefined ? {} : { user: options.user }),
    });

    fakeCli(bin, "glab", {});
  }

  const before = gitHub(bin).calls.length;

  const code = await KerpetenApp.run(
    {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: { ...ENV, ...options.env, PATH: `${bin}:${process.env.PATH ?? ""}` },
      cwd,
      now: () => 0,
      createClient: () => (created++ === 0 ? reviewerMock.client : judgeMock.client),
    },
    argv,
  );

  return {
    code,
    out: out.join("\n"),
    lines: out,
    err: err.join("\n"),
    bin,
    reviewerCalls: reviewerMock.calls,
    judgeCalls: judgeMock.calls,
    ghCalls: gitHub(bin)
      .calls.slice(before)
      .map((call) => call.args),
  };
}

/** The lines of stderr that the command reports itself, without the lines of the log. */
function reported(err: string): string[] {
  return err.split("\n").filter((line) => line.startsWith("kerpeten review: "));
}

/** The text of the one summary comment that is on the pull request of the fake GitHub in `bin`. */
function summaryBody(bin: string): string {
  const comments = gitHub(bin).conversation;

  if (comments.length !== 1) throw new Error(`the pull request has ${comments.length} comments in its conversation`);

  return comments[0]?.body ?? "";
}

describe("kerpeten review --mr: a later run reviews only the commits after the last reviewed one", () => {
  test("a second run after a new commit sends the reviewer only the new diff, reads the account before any model call, writes the new line comment and updates the same summary comment", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });

    expect(first.code).toBe(ExitCode.OK);
    expect(first.lines.slice(0, 3)).toEqual([MERGE_REQUEST, expect.stringContaining("1 changed files"), "scope: full"]);
    expect(first.ghCalls).not.toContainEqual(ACCOUNT);
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${head} -->`);

    const pushed = pushModulo(dir, first.bin);
    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: LATER_REVIEW });

    expect(second.err).not.toContain(" ERROR ");
    expect(second.code).toBe(ExitCode.OK);

    expect(second.lines.slice(0, 6)).toEqual([
      MERGE_REQUEST,
      `review: ${short(head)}..${short(pushed)}, 1 changed files, prompt reviewer v4`,
      `scope: incremental, since last reviewed commit ${short(head)}`,
      "findings: 1",
      "comment plan: 1 line comments, 0 in the summary, 0 already written, 0 stored",
      "comments written: 1 line comments, summary comment github:issue_comment/9003",
    ]);

    const prompt = promptText(second.reviewerCalls[0]);

    expect(prompt).toContain("+export const mod = (x: number, y: number) => x % y;");
    expect(prompt).not.toContain("+export const div");
    expect(prompt).toContain(`This merge request was reviewed before, up to commit ${head}.`);
    expect(prompt).toContain("Diff (unified, a/ is the last reviewed commit, b/ is the head):");
    expect(prompt).toContain("add mod\\n\\nThe remainder of a division.");
    expect(prompt).toContain("Changed files:\\n=== BEGIN DATA changed-files");
    expect(prompt).not.toContain("src/a.ts\\n=== END DATA changed-files");
    expect(promptText(first.reviewerCalls[0])).toContain("Diff (unified, a/ is the base, b/ is the head):");
    expect(promptText(first.reviewerCalls[0])).not.toContain("reviewed before");

    expect(second.ghCalls).toEqual([
      ...READS,
      ACCOUNT,
      [...GH_READ, PULL],
      [...POST, `${PULL}/reviews`, ...FROM_STDIN],
      [...GH_ALL, `${PULL}/reviews/9004/comments?per_page=100`],
      [...PATCH, "repos/Acme/Shop/issues/comments/9003", ...FROM_STDIN],
    ]);

    const github = gitHub(first.bin);

    expect(github.lineComments.map((comment) => [comment.path, comment.line, comment.commit_id])).toEqual([
      ["src/a.ts", 2, head],
      ["src/b.ts", 1, pushed],
    ]);

    expect(summaryBody(first.bin)).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${pushed}. Line comments in this run: 1.`,
        `Reviewed only the commits after ${short(head)}. Earlier findings are not listed again.`,
        `<!-- kerpeten:summary v1 head=${pushed} -->`,
      ].join("\n\n"),
    );

    expect(second.err).toContain(`"review scope" command=review scope=incremental from=${head} files=1`);
    expect(reported(second.err)).toEqual([]);
  });

  test("--json names the scope: full for the first run, incremental with the last reviewed commit for the second", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12", "--json"], { head, base });
    const printed = JSON.parse(first.out);

    expect(Object.keys(printed)).toEqual([
      "merge_request",
      "review_scope",
      "parts",
      "not_reviewed_files",
      "skipped_files",
      "findings",
      "comment_plan",
      "usage",
    ]);

    expect(printed.review_scope).toBe("full");

    pushModulo(dir, first.bin);

    const second = await run(dir, ["review", "--mr", "12", "--json"], { bin: first.bin, script: LATER_REVIEW });
    const again = JSON.parse(second.out);

    expect(Object.keys(again)).toEqual([
      "merge_request",
      "review_scope",
      "reviewed_from_sha",
      "parts",
      "not_reviewed_files",
      "skipped_files",
      "findings",
      "comment_plan",
      "usage",
    ]);

    expect([again.review_scope, again.reviewed_from_sha]).toEqual(["incremental", head]);
    expect(again.findings.map((item: { file: string }) => item.file)).toEqual(["src/b.ts"]);
  });

  test("a second run at the same commit calls no model and writes nothing: it says that nothing is new and ends with 0", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });
    const before = gitHub(first.bin);

    const second = await run(dir, ["review", "--mr", "12"], {
      bin: first.bin,
      script: NO_MODEL,
      judgeScript: NO_MODEL,
    });

    expect(second.code).toBe(ExitCode.OK);
    expect(second.reviewerCalls.length + second.judgeCalls.length).toBe(0);

    expect(second.lines).toEqual([
      MERGE_REQUEST,
      `review: ${short(head)}..${short(head)}, 0 changed files, prompt reviewer v4`,
      `scope: nothing new since last reviewed commit ${short(head)}; --full reviews the whole pull request again`,
      "findings: 0",
      "tool calls: 0",
      "judge tool calls: 0",
    ]);

    expect(second.ghCalls).toEqual([...READS, ACCOUNT]);
    expect(gitHubWrites(first.bin).length).toBe(2);
    expect(gitHub(first.bin).conversation).toEqual(before.conversation);
    expect(gitHub(first.bin).lineComments).toEqual(before.lineComments);
    expect(reported(second.err)).toEqual([]);

    const json = await run(dir, ["review", "--mr", "12", "--json"], {
      bin: first.bin,
      script: NO_MODEL,
      judgeScript: NO_MODEL,
    });

    expect(json.code).toBe(ExitCode.OK);

    expect(JSON.parse(json.out)).toEqual({
      merge_request: expect.objectContaining({ mr: 12, head_sha: head }),
      review_scope: "incremental",
      reviewed_from_sha: head,
      parts: [],
      not_reviewed_files: [],
      skipped_files: [],
      findings: [],
      usage: [],
    });
  });

  test("a run without a finding leaves the last reviewed commit too: the run after a new commit is incremental", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base, script: NO_FINDINGS });

    expect(first.code).toBe(ExitCode.OK);
    expect(summaryBody(first.bin)).toContain("The review found nothing to report.");
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${head} -->`);

    const pushed = pushModulo(dir, first.bin);
    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: NO_FINDINGS });

    expect(second.code).toBe(ExitCode.OK);
    expect(second.lines[2]).toBe(`scope: incremental, since last reviewed commit ${short(head)}`);
    expect(promptText(second.reviewerCalls[0])).not.toContain("+export const div");

    expect(summaryBody(first.bin)).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${pushed}. Line comments in this run: 0.`,
        `Reviewed only the commits after ${short(head)}. Earlier findings are not listed again.`,
        "The review found nothing to report.",
        `<!-- kerpeten:summary v1 head=${pushed} -->`,
      ].join("\n\n"),
    );
  });

  test("uncommitted changes stop the review before the account is read", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });

    pushModulo(dir, first.bin);
    write(dir, { "src/b.ts": "export const mod = 0;\n" });

    const second = await run(dir, ["review", "--mr", "12"], {
      bin: first.bin,
      script: NO_MODEL,
      judgeScript: NO_MODEL,
    });

    expect(second.code).toBe(ExitCode.USAGE);
    expect(reported(second.err).join("\n")).toContain("1 tracked file has uncommitted changes: src/b.ts");
    expect(second.ghCalls).toEqual([[...GH_READ, PULL]]);
    expect(second.reviewerCalls.length).toBe(0);
  });

  test("--full reviews the whole pull request again, without a reason and without reading the account", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });
    const pushed = pushModulo(dir, first.bin);
    const second = await run(dir, ["review", "--mr", "12", "--full"], { bin: first.bin, script: NO_FINDINGS });

    expect(second.code).toBe(ExitCode.OK);

    expect(second.lines.slice(1, 3)).toEqual([
      `review: ${short(base)}..${short(pushed)}, 2 changed files, prompt reviewer v4`,
      "scope: full",
    ]);

    expect(promptText(second.reviewerCalls[0])).toContain("+export const div");
    expect(promptText(second.reviewerCalls[0])).toContain("+export const mod");
    expect(second.ghCalls).not.toContainEqual(ACCOUNT);
    expect(summaryBody(first.bin)).not.toContain("Reviewed only the commits after");
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${pushed} -->`);
  });

  test("--dry-run --mr chooses the same scope, shows the summary it would write and leaves the last reviewed commit where it is", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });
    const written = summaryBody(first.bin);
    const pushed = pushModulo(dir, first.bin);

    const dry = await run(dir, ["review", "--dry-run", "--mr", "12", "--json"], {
      bin: first.bin,
      script: LATER_REVIEW,
    });

    const printed = JSON.parse(dry.out);

    expect(dry.code).toBe(ExitCode.OK);
    expect([printed.review_scope, printed.reviewed_from_sha]).toEqual(["incremental", head]);
    expect(promptText(dry.reviewerCalls[0])).not.toContain("+export const div");

    expect(printed.comment_plan.summary.body).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${pushed}. Line comments in this run: 1.`,
        `Reviewed only the commits after ${short(head)}. Earlier findings are not listed again.`,
        `<!-- kerpeten:summary v1 head=${pushed} -->`,
      ].join("\n\n"),
    );

    expect(dry.ghCalls).toEqual([...READS, ACCOUNT]);
    expect(summaryBody(first.bin)).toBe(written);

    const text = await run(dir, ["review", "--dry-run", "--mr", "12"], { bin: first.bin, script: LATER_REVIEW });

    expect(text.lines[2]).toBe(`scope: incremental, since last reviewed commit ${short(head)}`);

    const real = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: LATER_REVIEW });

    expect(real.lines[2]).toBe(`scope: incremental, since last reviewed commit ${short(head)}`);
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${pushed} -->`);
  });
});

describe("kerpeten review --mr: a review that falls back to the whole pull request says why", () => {
  test("a summary comment of another login is ignored, whatever commit its marker names: the pull request is reviewed as a whole, and the reason is in the text and in the JSON", async () => {
    const { dir, base, head } = repo();

    const forged: FakeIssueComment = {
      id: 77,
      user: { login: "somebody-else" },
      body: `## Kerpeten review\n\nNothing to see.\n\n<!-- kerpeten:summary v1 head=${head} -->`,
      created_at: FakeGitHub.NOW,
    };

    const options = { head, base, conversation: [forged], rules: { foreignComments: [77] } };
    const result = await run(dir, ["review", "--mr", "12"], options);

    expect(result.code).toBe(ExitCode.OK);
    expect(result.reviewerCalls.length).toBeGreaterThan(0);

    expect(result.lines.slice(1, 4)).toEqual([
      `review: ${short(base)}..${short(head)}, 1 changed files, prompt reviewer v4`,
      "scope: full, fallback: the summary comment that is there was written by another account",
      "findings: 1",
    ]);

    expect(result.ghCalls.slice(0, 5)).toEqual([...READS, ACCOUNT]);
    expect(promptText(result.reviewerCalls[0])).toContain("+export const div");
    expect(gitHub(result.bin).conversation[0]).toEqual(forged);
    expect(gitHub(result.bin).conversation.map((comment) => comment.user.login)).toEqual(["somebody-else", "the-user"]);

    expect(result.err).toContain(
      'WARN "review scope: the whole change, not only the new commits" command=review scope=full fallback=other_account',
    );

    const json = await run(dir, ["review", "--dry-run", "--mr", "12", "--json"], options);
    const printed = JSON.parse(json.out);

    expect(Object.keys(printed)).toEqual([
      "merge_request",
      "review_scope",
      "full_fallback_reason",
      "parts",
      "not_reviewed_files",
      "skipped_files",
      "findings",
      "comment_plan",
      "usage",
    ]);

    expect([printed.review_scope, printed.full_fallback_reason]).toEqual(["full", "other_account"]);
  });

  test("outside GitHub Actions a sign-in that cannot read its own account always gets the whole pull request, with the reason", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });

    expect(first.code).toBe(ExitCode.OK);

    const account = FakeGitHub.refusal(403, "Resource not accessible by integration");
    const pushed = pushModulo(dir, first.bin, { account });
    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: NO_FINDINGS });

    expect(second.code).toBe(ExitCode.OK);

    expect(second.lines.slice(1, 3)).toEqual([
      `review: ${short(base)}..${short(pushed)}, 2 changed files, prompt reviewer v4`,
      "scope: full, fallback: the account that runs the review could not be read",
    ]);

    expect(promptText(second.reviewerCalls[0])).toContain("+export const div");

    expect(second.err).toContain(
      'WARN "the account of the review could not be read" command=review error="the account gh is signed in to github.com with was not read: gh api failed (exit 1): gh: Resource not accessible by integration (HTTP 403)"',
    );

    const json = await run(dir, ["review", "--dry-run", "--mr", "12", "--json"], {
      bin: first.bin,
      script: NO_FINDINGS,
    });

    expect(JSON.parse(json.out).full_fallback_reason).toBe("account_unknown");
  });

  test("a branch that was rewritten since the last review is reviewed as a whole, and the output names the last reviewed commit", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });

    sh(dir, ["commit", "-q", "--amend", "-m", "add div, reworded"]);

    const rewritten = sh(dir, ["rev-parse", "HEAD"]);

    pushToGitHub(first.bin, rewritten);

    const json = await run(dir, ["review", "--dry-run", "--mr", "12", "--json"], {
      bin: first.bin,
      script: NO_FINDINGS,
    });

    const printed = JSON.parse(json.out);

    expect([printed.review_scope, printed.full_fallback_reason]).toEqual(["full", "not_ancestor"]);
    expect("reviewed_from_sha" in printed).toBe(false);

    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: NO_FINDINGS });

    expect(second.code).toBe(ExitCode.OK);

    expect(second.lines.slice(1, 3)).toEqual([
      `review: ${short(base)}..${short(rewritten)}, 1 changed files, prompt reviewer v4`,
      `scope: full, fallback: the last reviewed commit is no longer part of the branch (last reviewed commit ${short(head)})`,
    ]);

    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${rewritten} -->`);
  });

  test("a run that was not whole does not move the last reviewed commit: after a line comment that failed, the next run reviews the whole pull request again and says why", async () => {
    const { dir, base, head } = repo();
    const rules = { review: FakeGitHub.refusal(502, "Server Error") };
    const first = await run(dir, ["review", "--mr", "12"], { head, base, rules });

    expect(first.code).toBe(ExitCode.FAILED);
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${base} -->`);

    pushToGitHub(first.bin, head, {});

    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin });

    expect(second.code).toBe(ExitCode.OK);

    expect(second.lines.slice(1, 3)).toEqual([
      `review: ${short(base)}..${short(head)}, 1 changed files, prompt reviewer v4`,
      `scope: full, fallback: the last review was not whole (last reviewed commit ${short(base)})`,
    ]);

    expect(gitHub(first.bin).lineComments.map((comment) => [comment.path, comment.line])).toEqual([["src/a.ts", 2]]);
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${head} -->`);

    const third = await run(dir, ["review", "--mr", "12"], {
      bin: first.bin,
      script: NO_MODEL,
      judgeScript: NO_MODEL,
    });

    expect(third.lines[2]).toBe(
      `scope: nothing new since last reviewed commit ${short(head)}; --full reviews the whole pull request again`,
    );
  });

  test("an incremental run that was not whole leaves the last reviewed commit where it was, so the next run starts from it again", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });
    const pushed = pushModulo(dir, first.bin);

    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: LATER_REVIEW });

    expect(second.lines[2]).toBe(`scope: incremental, since last reviewed commit ${short(head)}`);
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${pushed} -->`);

    write(dir, { "src/c.ts": "export const c = 1;\n" });

    const third = commit(dir, "add c");

    pushToGitHub(first.bin, third, { review: FakeGitHub.refusal(502, "Server Error") });

    const failing = { ...later, file: "src/c.ts", title: "In c", evidence: [{ location: "src/c.ts:1" }] };
    const script = [{ text: "done" }, { text: JSON.stringify({ findings: [failing] }) }];
    const failed = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script });

    expect(failed.code).toBe(ExitCode.FAILED);
    expect(failed.lines[2]).toBe(`scope: incremental, since last reviewed commit ${short(pushed)}`);
    expect(summaryBody(first.bin)).toContain(`Reviewed only the commits after ${short(pushed)}.`);
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${pushed} -->`);

    pushToGitHub(first.bin, third, {});

    const again = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script });

    expect(again.code).toBe(ExitCode.OK);
    expect(again.lines[2]).toBe(`scope: incremental, since last reviewed commit ${short(pushed)}`);
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${third} -->`);
  });
});

describe("kerpeten review --mr: a file whose diff past the input limit is left unread does not move the last reviewed commit", () => {
  const BIG_LINES = 20_000;

  const PARALLEL_ONE = "limits: { max_reviewer_parallel: 1 }\n";

  const NOT_REVIEWED_NOTE =
    "⚠️ **Partial review:** changed files that were not reviewed: 1, so findings may be missing. The output of the review run lists them.";

  const NOT_REVIEWED_REPORT = "kerpeten review: 1 changed file was not reviewed; the output lists them";

  /** The text lines of a run of two parts whose second, `src/big.ts`, was cut and not read past the cut. */
  function unreadLines(first: string): string[] {
    return [
      "parts: 2",
      "  part 1/2 code, 1 file: reviewed",
      `    ${first}`,
      "  part 2/2 code, 1 file, diff cut at 400000 characters: partial (diff_unread)",
      "    src/big.ts",
      "review: PARTIAL, not reviewed files: 1",
      "  src/big.ts (part 2: diff_unread)",
    ];
  }

  /** A file of more than 400,000 characters, whose diff alone is longer than the reviewer's input limit. */
  function bigFile(): string {
    return Array.from({ length: BIG_LINES }, (_, index) => `export const value${index} = ${index};\n`).join("");
  }

  /**
   * The repository of `repo`, with one session at a time so the sessions take the script in order, whose head commit
   * also adds the big file `src/big.ts`.
   */
  function repoWithBigDiff(): { dir: string; base: string; head: string } {
    const { dir, base } = repo(PARALLEL_ONE);

    write(dir, { "src/big.ts": bigFile() });

    return { dir, base, head: commit(dir, "add div and a big file") };
  }

  /** The script of a session that reads all of `src/big.ts` with read_file, page by page, and finds nothing. */
  function readsBigFile(): Parameters<typeof mockClient>[0] {
    const pages = Array.from({ length: BIG_LINES / 2000 }, (_, index) => ({
      name: "read_file",
      input: { path: "src/big.ts", start_line: index * 2000 + 1 },
    }));

    return [{ toolCalls: pages }, ...NO_FINDINGS];
  }

  test("a full run that leaves the cut part unread keeps the marker at the base, says so in the text, on stderr and in the summary, and the next run reviews the whole pull request again", async () => {
    const { dir, base, head } = repoWithBigDiff();
    const first = await run(dir, ["review", "--mr", "12"], { head, base, script: [...REVIEW, ...NO_FINDINGS] });

    expect(first.code).toBe(ExitCode.OK);

    expect(first.lines.slice(1, 12)).toEqual([
      `review: ${short(base)}..${short(head)}, 2 changed files, prompt reviewer v4`,
      "scope: full",
      ...unreadLines("src/a.ts"),
      "findings: 1",
      "comment plan: 1 line comments, 0 in the summary, 0 already written, 0 stored",
    ]);

    expect(reported(first.err)).toEqual([NOT_REVIEWED_REPORT]);

    expect(summaryBody(first.bin)).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${head}. Line comments in this run: 1.`,
        NOT_REVIEWED_NOTE,
        `<!-- kerpeten:summary v1 head=${base} -->`,
      ].join("\n\n"),
    );

    const bigPrompt = promptText(first.reviewerCalls[2]);

    expect(bigPrompt).toContain("This is part 2 of 2: the diff below holds only the files of this part.");
    expect(bigPrompt).toContain("so the diff below is cut at 400000 characters. The rest of its changes are on lines");
    expect(bigPrompt).not.toContain("+export const div");

    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: [...REVIEW, ...NO_FINDINGS] });

    expect(second.code).toBe(ExitCode.OK);

    expect(second.lines.slice(1, 10)).toEqual([
      `review: ${short(base)}..${short(head)}, 2 changed files, prompt reviewer v4`,
      `scope: full, fallback: the last review was not whole (last reviewed commit ${short(base)})`,
      ...unreadLines("src/a.ts"),
    ]);

    expect(promptText(second.reviewerCalls[0])).toContain("+export const div");
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${base} -->`);
  });

  test("a run whose session reads the cut part with read_file reviews the file whole and moves the marker to the head", async () => {
    const { dir, base, head } = repoWithBigDiff();
    const first = await run(dir, ["review", "--mr", "12"], { head, base, script: [...REVIEW, ...readsBigFile()] });

    expect(first.code).toBe(ExitCode.OK);

    expect(first.lines.slice(3, 9)).toEqual([
      "parts: 2",
      "  part 1/2 code, 1 file: reviewed",
      "    src/a.ts",
      "  part 2/2 code, 1 file, diff cut at 400000 characters: reviewed",
      "    src/big.ts",
      "findings: 1",
    ]);

    expect(reported(first.err)).toEqual([]);
    expect(summaryBody(first.bin)).not.toContain("Partial review");
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${head} -->`);
  });

  test("a session that reads every head-side line past the cut leaves the file not reviewed when the cut part also removes lines", async () => {
    const { dir } = repo(PARALLEL_ONE);

    write(dir, { "src/big.ts": bigFile() });

    const base = commit(dir, "add a big file");

    write(dir, {
      "src/big.ts": Array.from(
        { length: BIG_LINES },
        (_, index) => `export const value${index} = ${index + 1};\n`,
      ).join(""),
    });

    const head = commit(dir, "change every line of the big file");
    const result = await run(dir, ["review", "--mr", "12"], { head, base, script: readsBigFile() });

    expect(result.code).toBe(ExitCode.OK);

    expect(result.lines.slice(3, 7)).toEqual([
      "parts: 1",
      "  part 1/1 code, 1 file, diff cut at 400000 characters: partial (diff_unread)",
      "    src/big.ts",
      "review: PARTIAL, not reviewed files: 1",
    ]);

    expect(promptText(result.reviewerCalls[0])).toContain(
      "The cut part also removes lines, which are not shown anywhere: no tool reads the old side of the file, so the file counts as not reviewed whole however much of it you read.",
    );

    expect(reported(result.err)).toEqual([NOT_REVIEWED_REPORT]);
    expect(summaryBody(result.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${base} -->`);
  });

  test("--json gives the parts with diff_cut_at, the file not reviewed and the note in the summary it plans; a diff that fits is one part without them", async () => {
    const { dir, base, head } = repoWithBigDiff();

    const cut = await run(dir, ["review", "--dry-run", "--mr", "12", "--json"], {
      head,
      base,
      script: [...REVIEW, ...NO_FINDINGS],
    });

    const printed = JSON.parse(cut.out);

    expect(cut.code).toBe(ExitCode.OK);

    expect(printed.parts).toEqual([
      { part: 1, kind: "code", files: ["src/a.ts"], fit: "within_budget", status: "reviewed", findings: 1 },
      {
        part: 2,
        kind: "code",
        files: ["src/big.ts"],
        fit: "over_limit",
        status: "partial",
        reason: "diff_unread",
        diff_cut_at: 400_000,
        findings: 0,
      },
    ]);

    expect(printed.not_reviewed_files).toEqual([{ file: "src/big.ts", part: 2, reason: "diff_unread" }]);
    expect(printed.comment_plan.summary.body).toContain(`\n\n${NOT_REVIEWED_NOTE}\n\n`);
    expect(printed.comment_plan.summary.body).toEndWith(`<!-- kerpeten:summary v1 head=${base} -->`);
    expect(reported(cut.err)).toEqual([NOT_REVIEWED_REPORT]);

    const small = repo();
    const whole = await run(small.dir, ["review", "--dry-run", "--mr", "12", "--json"], small);
    const plain = JSON.parse(whole.out);

    expect(plain.parts).toEqual([
      { part: 1, kind: "code", files: ["src/a.ts"], fit: "within_budget", status: "reviewed", findings: 1 },
    ]);

    expect(plain.not_reviewed_files).toEqual([]);
    expect(plain.comment_plan.summary.body).not.toContain("Partial review");
    expect(plain.comment_plan.summary.body).toEndWith(`<!-- kerpeten:summary v1 head=${small.head} -->`);
    expect(reported(whole.err)).toEqual([]);
  });

  test("an incremental run that leaves the cut part unread leaves the marker at the last reviewed commit, so the next run reviews the same commits again", async () => {
    const { dir, base, head } = repo(PARALLEL_ONE);
    const first = await run(dir, ["review", "--mr", "12"], { head, base });

    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${head} -->`);

    write(dir, { "src/b.ts": "export const mod = (x: number, y: number) => x % y;\n", "src/big.ts": bigFile() });

    const pushed = commit(dir, "add mod and a big file");

    pushToGitHub(first.bin, pushed);

    const script = [...LATER_REVIEW, ...NO_FINDINGS];
    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script });

    expect(second.code).toBe(ExitCode.OK);

    expect(second.lines.slice(1, 10)).toEqual([
      `review: ${short(head)}..${short(pushed)}, 2 changed files, prompt reviewer v4`,
      `scope: incremental, since last reviewed commit ${short(head)}`,
      ...unreadLines("src/b.ts"),
    ]);

    expect(reported(second.err)).toEqual([NOT_REVIEWED_REPORT]);

    expect(summaryBody(first.bin)).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${pushed}. Line comments in this run: 1.`,
        `Reviewed only the commits after ${short(head)}. Earlier findings are not listed again.`,
        NOT_REVIEWED_NOTE,
        `<!-- kerpeten:summary v1 head=${head} -->`,
      ].join("\n\n"),
    );

    const third = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script });

    expect(third.lines.slice(1, 10)).toEqual([
      `review: ${short(head)}..${short(pushed)}, 2 changed files, prompt reviewer v4`,
      `scope: incremental, since last reviewed commit ${short(head)}`,
      ...unreadLines("src/b.ts"),
    ]);

    const prompt = promptText(third.reviewerCalls[0]);

    expect(prompt).toContain(`This merge request was reviewed before, up to commit ${head}.`);
    expect(prompt).toContain("+export const mod");
    expect(prompt).not.toContain("+export const div");
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${head} -->`);
  });
});

describe("kerpeten review --mr: the skipped files of an incremental run are those of the new commits", () => {
  const LOGO = ["skipped files: 1", "  logo.png (binary)"];

  const LOCK = ["skipped files: 1", "  bun.lock (lockfile)"];

  const third = {
    ...finding,
    start_line: 3,
    end_line: 3,
    title: "Modulo by zero",
    evidence: [{ location: "src/a.ts:3" }],
  };

  const THIRD_REVIEW = [{ text: "done" }, { text: JSON.stringify({ findings: [third] }) }];

  /** The repository of `repo` with one more commit on its branch, which adds a binary file: the head is that commit. */
  function repoWithLogo(): { dir: string; base: string; head: string } {
    const { dir, base } = repo();

    write(dir, { "logo.png": new Uint8Array([1, 0, 2]) });

    return { dir, base, head: commit(dir, "add a logo") };
  }

  /** Commits `files` on the branch of `dir` and pushes the commit to the fake GitHub in `bin`. Gives that commit. */
  function push(dir: string, bin: string, files: Record<string, string>, message: string): string {
    write(dir, files);

    const head = commit(dir, message);

    pushToGitHub(bin, head);

    return head;
  }

  const MODULO = {
    "src/a.ts":
      "export const a = 1;\nexport const div = (x: number, y: number) => x / y;\nexport const mod = (x: number, y: number) => x % y;\n",
  };

  test("new commits that change src/a.ts and bun.lock: the output and the reviewer get bun.lock as the one skipped file, not the file an earlier commit added, and the judge still gets the diff of the whole pull request", async () => {
    const { dir, base, head } = repoWithLogo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });

    expect(first.code).toBe(ExitCode.OK);

    expect(first.lines.slice(1, 5)).toEqual([
      `review: ${short(base)}..${short(head)}, 1 changed files, prompt reviewer v4`,
      "scope: full",
      ...LOGO,
    ]);

    expect(promptText(first.reviewerCalls[0])).toContain("logo.png (binary)");

    const pushed = push(dir, first.bin, { ...MODULO, "bun.lock": "lock v2\n" }, "add mod, update the lock file");

    const json = await run(dir, ["review", "--dry-run", "--mr", "12", "--json"], {
      bin: first.bin,
      script: THIRD_REVIEW,
    });

    const printed = JSON.parse(json.out);

    expect([printed.review_scope, printed.reviewed_from_sha]).toEqual(["incremental", head]);
    expect(printed.skipped_files).toEqual([{ file: "bun.lock", rule: "lockfile" }]);

    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: THIRD_REVIEW });

    expect(second.code).toBe(ExitCode.OK);

    expect(second.lines.slice(0, 8)).toEqual([
      MERGE_REQUEST,
      `review: ${short(head)}..${short(pushed)}, 1 changed files, prompt reviewer v4`,
      `scope: incremental, since last reviewed commit ${short(head)}`,
      ...LOCK,
      "findings: 1",
      "comment plan: 1 line comments, 0 in the summary, 0 already written, 0 stored",
      "comments written: 1 line comments, summary comment github:issue_comment/9003",
    ]);

    const prompt = promptText(second.reviewerCalls[0]);

    expect(prompt).toMatch(
      /=== BEGIN DATA skipped-files \S+ ===\\nbun\.lock \(lockfile\)\\n=== END DATA skipped-files/,
    );

    expect(prompt).not.toContain("logo.png");
    expect(prompt).not.toContain("lock v2");
    expect(prompt).toContain("+export const mod");
    expect(prompt).not.toContain("+export const div");
    expect(promptText(second.judgeCalls[0])).toContain("+export const div");
    expect(promptText(second.judgeCalls[0])).toContain("+export const mod");

    expect(gitHub(first.bin).lineComments.map((comment) => [comment.path, comment.line, comment.commit_id])).toEqual([
      ["src/a.ts", 2, head],
      ["src/a.ts", 3, pushed],
    ]);

    expect(second.err).toContain(
      `"review scope" command=review scope=incremental from=${head} files=1 skipped_files=1`,
    );
  });

  test("new commits that change only bun.lock end before any model call: nothing is written, the run lists the skipped file and ends with 0, and the next run starts from the same commit", async () => {
    const { dir, base, head } = repoWithLogo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });
    const written = summaryBody(first.bin);
    const locked = push(dir, first.bin, { "bun.lock": "lock v2\n" }, "update the lock file");

    const second = await run(dir, ["review", "--mr", "12"], {
      bin: first.bin,
      script: NO_MODEL,
      judgeScript: NO_MODEL,
    });

    expect(second.code).toBe(ExitCode.OK);
    expect(second.reviewerCalls.length + second.judgeCalls.length).toBe(0);

    expect(second.lines).toEqual([
      MERGE_REQUEST,
      `review: ${short(head)}..${short(locked)}, 0 changed files, prompt reviewer v4`,
      `scope: incremental, since last reviewed commit ${short(head)}`,
      ...LOCK,
      "findings: 0",
      "tool calls: 0",
      "judge tool calls: 0",
    ]);

    expect(second.ghCalls).toEqual([...READS, ACCOUNT]);
    expect(summaryBody(first.bin)).toBe(written);
    expect(second.err).toContain(`"nothing to review" command=review from=${head} head=${locked} skipped_files=1`);

    const json = await run(dir, ["review", "--mr", "12", "--json"], {
      bin: first.bin,
      script: NO_MODEL,
      judgeScript: NO_MODEL,
    });

    expect(JSON.parse(json.out)).toEqual({
      merge_request: expect.objectContaining({ mr: 12, head_sha: locked }),
      review_scope: "incremental",
      reviewed_from_sha: head,
      parts: [],
      not_reviewed_files: [],
      skipped_files: [{ file: "bun.lock", rule: "lockfile" }],
      findings: [],
      usage: [],
    });

    const pushed = push(dir, first.bin, MODULO, "add mod");
    const third = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: NO_FINDINGS });

    expect(third.lines.slice(1, 5)).toEqual([
      `review: ${short(head)}..${short(pushed)}, 1 changed files, prompt reviewer v4`,
      `scope: incremental, since last reviewed commit ${short(head)}`,
      ...LOCK,
    ]);

    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${pushed} -->`);
  });

  test("a review that falls back to the whole pull request, and one with --full, list the skipped files of the whole change", async () => {
    const { dir, base, head } = repoWithLogo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });

    push(dir, first.bin, { ...MODULO, "bun.lock": "lock v2\n" }, "add mod, update the lock file");
    sh(dir, ["reset", "-q", "--soft", base]);

    const rewritten = commit(dir, "add div, a logo and mod in one commit");

    pushToGitHub(first.bin, rewritten);

    const whole = ["skipped files: 2", "  bun.lock (lockfile)", "  logo.png (binary)"];
    const fallback = await run(dir, ["review", "--dry-run", "--mr", "12"], { bin: first.bin, script: NO_FINDINGS });

    expect(fallback.lines.slice(1, 6)).toEqual([
      `review: ${short(base)}..${short(rewritten)}, 1 changed files, prompt reviewer v4`,
      `scope: full, fallback: the last reviewed commit is no longer part of the branch (last reviewed commit ${short(head)})`,
      ...whole,
    ]);

    expect(promptText(fallback.reviewerCalls[0])).toContain("bun.lock (lockfile)\\nlogo.png (binary)");

    const json = await run(dir, ["review", "--dry-run", "--mr", "12", "--json"], {
      bin: first.bin,
      script: NO_FINDINGS,
    });

    const printed = JSON.parse(json.out);

    expect([printed.review_scope, printed.full_fallback_reason]).toEqual(["full", "not_ancestor"]);

    expect(printed.skipped_files).toEqual([
      { file: "bun.lock", rule: "lockfile" },
      { file: "logo.png", rule: "binary" },
    ]);

    const full = await run(dir, ["review", "--dry-run", "--mr", "12", "--full"], {
      bin: first.bin,
      script: NO_FINDINGS,
    });

    expect(full.lines.slice(2, 6)).toEqual(["scope: full", ...whole]);
  });

  test("a run with nothing new lists no skipped file, although the whole change has one", async () => {
    const { dir, base, head } = repoWithLogo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });

    expect(first.lines.slice(3, 5)).toEqual(LOGO);

    const second = await run(dir, ["review", "--mr", "12"], {
      bin: first.bin,
      script: NO_MODEL,
      judgeScript: NO_MODEL,
    });

    expect(second.lines).toEqual([
      MERGE_REQUEST,
      `review: ${short(head)}..${short(head)}, 0 changed files, prompt reviewer v4`,
      `scope: nothing new since last reviewed commit ${short(head)}; --full reviews the whole pull request again`,
      "findings: 0",
      "tool calls: 0",
      "judge tool calls: 0",
    ]);

    const json = await run(dir, ["review", "--mr", "12", "--json"], {
      bin: first.bin,
      script: NO_MODEL,
      judgeScript: NO_MODEL,
    });

    expect(JSON.parse(json.out).skipped_files).toEqual([]);
  });
});

describe("kerpeten review --mr inside GitHub Actions: the token of the workflow", () => {
  const ACTIONS = { GITHUB_ACTIONS: "true" };

  const BOT = "github-actions[bot]";

  const refused = { account: FakeGitHub.refusal(403, "Resource not accessible by integration") };

  const TAKEN =
    'WARN "the account of gh could not be read; the run is inside GitHub Actions, so the account of the workflow\'s token is taken" command=review account="github-actions[bot]" error="gh api failed (exit 1): gh: Resource not accessible by integration (HTTP 403)"';

  test("a second run after a new commit is incremental: the token cannot read its account, the summary comment is written by github-actions[bot], and that name is taken and said in the log", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base, rules: refused, user: BOT, env: ACTIONS });

    expect(first.code).toBe(ExitCode.OK);
    expect(first.lines[2]).toBe("scope: full");
    expect(first.ghCalls).not.toContainEqual(ACCOUNT);
    expect(gitHub(first.bin).conversation.map((comment) => comment.user.login)).toEqual([BOT]);

    const pushed = pushModulo(dir, first.bin);
    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: LATER_REVIEW, env: ACTIONS });

    expect(second.code).toBe(ExitCode.OK);

    expect(second.lines.slice(1, 3)).toEqual([
      `review: ${short(head)}..${short(pushed)}, 1 changed files, prompt reviewer v4`,
      `scope: incremental, since last reviewed commit ${short(head)}`,
    ]);

    expect(second.ghCalls.slice(0, 5)).toEqual([...READS, ACCOUNT]);
    expect(promptText(second.reviewerCalls[0])).not.toContain("+export const div");
    expect(second.err).toContain(TAKEN);
    expect(second.err).not.toContain("the account of the review could not be read");
    expect(reported(second.err)).toEqual([]);
    expect(summaryBody(first.bin)).toEndWith(`<!-- kerpeten:summary v1 head=${pushed} -->`);

    const third = await run(dir, ["review", "--mr", "12"], {
      bin: first.bin,
      script: NO_MODEL,
      judgeScript: NO_MODEL,
      env: ACTIONS,
    });

    expect(third.lines[2]).toBe(
      `scope: nothing new since last reviewed commit ${short(pushed)}; --full reviews the whole pull request again`,
    );
  });

  test("the author of the summary comment is compared with the taken name without regard to case", async () => {
    const { dir, base, head } = repo();
    const options = { head, base, rules: refused, user: "GitHub-Actions[bot]", env: ACTIONS };
    const first = await run(dir, ["review", "--mr", "12"], options);

    expect(gitHub(first.bin).conversation.map((comment) => comment.user.login)).toEqual(["GitHub-Actions[bot]"]);

    pushModulo(dir, first.bin);

    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: NO_FINDINGS, env: ACTIONS });

    expect(second.lines[2]).toBe(`scope: incremental, since last reviewed commit ${short(head)}`);
  });

  test("a job that runs with the token of another app finds no summary comment of github-actions[bot]: the whole pull request is reviewed, with other_account", async () => {
    const { dir, base, head } = repo();
    const options = { head, base, rules: refused, user: "some-app[bot]", env: ACTIONS };
    const first = await run(dir, ["review", "--mr", "12"], options);

    expect(first.code).toBe(ExitCode.OK);
    expect(gitHub(first.bin).conversation.map((comment) => comment.user.login)).toEqual(["some-app[bot]"]);

    const pushed = pushModulo(dir, first.bin);
    const second = await run(dir, ["review", "--mr", "12"], { bin: first.bin, script: NO_FINDINGS, env: ACTIONS });

    expect(second.code).toBe(ExitCode.OK);

    expect(second.lines.slice(1, 3)).toEqual([
      `review: ${short(base)}..${short(pushed)}, 2 changed files, prompt reviewer v4`,
      "scope: full, fallback: the summary comment that is there was written by another account",
    ]);

    expect(promptText(second.reviewerCalls[0])).toContain("+export const div");
    expect(second.err).toContain(TAKEN);

    const json = await run(dir, ["review", "--dry-run", "--mr", "12", "--json"], {
      bin: first.bin,
      script: NO_FINDINGS,
      env: ACTIONS,
    });

    expect(JSON.parse(json.out).full_fallback_reason).toBe("other_account");
  });

  test("the same refusal outside GitHub Actions stays account_unknown, and inside it a read that fails for another reason does too", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base, rules: refused, user: BOT });

    pushModulo(dir, first.bin);

    const outside = await run(dir, ["review", "--dry-run", "--mr", "12", "--json"], {
      bin: first.bin,
      script: NO_FINDINGS,
    });

    expect(JSON.parse(outside.out).full_fallback_reason).toBe("account_unknown");
    expect(outside.err).not.toContain("is taken");

    pushToGitHub(first.bin, sh(dir, ["rev-parse", "HEAD"]), { account: FakeGitHub.refusal(401, "Bad credentials") });

    const inside = await run(dir, ["review", "--dry-run", "--mr", "12", "--json"], {
      bin: first.bin,
      script: NO_FINDINGS,
      env: ACTIONS,
    });

    expect(JSON.parse(inside.out).full_fallback_reason).toBe("account_unknown");
    expect(inside.err).not.toContain("is taken");

    expect(inside.err).toContain(
      'WARN "the account of the review could not be read" command=review error="the account gh is signed in to github.com with was not read: gh api failed (exit 1): gh: Bad credentials (HTTP 401)"',
    );
  });
});

describe("kerpeten review: --full without --mr", () => {
  test("is accepted and changes nothing: a review without a pull request always covers the whole change", async () => {
    const { dir, base, head } = repo();
    const plain = await run(dir, ["review", "--dry-run", "--base", "main"], { script: NO_FINDINGS });
    const full = await run(dir, ["review", "--dry-run", "--base", "main", "--full"], { script: NO_FINDINGS });

    expect(full.code).toBe(ExitCode.OK);
    expect(full.lines).toEqual(plain.lines);
    expect(full.lines[0]).toBe(`review: ${short(base)}..${short(head)}, 1 changed files, prompt reviewer v4`);
    expect(full.out).not.toContain("scope:");
    expect(full.ghCalls).toEqual([]);

    const json = await run(dir, ["review", "--dry-run", "--base", "main", "--full", "--json"], {
      script: NO_FINDINGS,
    });

    expect(JSON.parse(json.out).review_scope).toBe("full");
  });
});
