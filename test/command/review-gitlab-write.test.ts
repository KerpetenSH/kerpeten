import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "@kerpetensh/harness-kit";
import { KerpetenApp } from "../../src/app/KerpetenApp.ts";
import { commit, sh, tempRepo, write } from "../capability/git/git-utils.ts";
import { FakeGitLab } from "../capability/platform/FakeGitLab.ts";
import {
  fakeCli,
  fakeGitLab,
  GITLAB_ORIGIN,
  generalNote,
  ghCalls,
  gitLab,
  gitLabNotes,
  gitLabWrites,
  mergeRequestJson,
  pushToGitLab,
} from "../capability/platform/platform-utils.ts";
import type {
  FakeDiffFields,
  FakeDiscussion,
  FakeDraft,
  FakeGitLabRules,
} from "../capability/platform/types/fake-gitlab.ts";
import { mockClient, promptText } from "../test-utils.ts";

const KEY = "sk-test-secret-value-123";

const KIMI_URL = "https://api.kimi.com/coding/v1";

const ENV = { KERPETEN_TRUSTED_ENDPOINTS: `KIMI_API_KEY=${KIMI_URL}`, KIMI_API_KEY: KEY };

const CONFIG = `models:
  reviewer: { provider: anthropic, model: k3.1-pro, base_url: "${KIMI_URL}", api_key_env: KIMI_API_KEY, max_output_tokens: 3000 }
  judge: { provider: anthropic, model: k3.1-judge, base_url: "${KIMI_URL}", api_key_env: KIMI_API_KEY, max_output_tokens: 2000 }
`;

const READ = ["api", "--method", "GET", "--output", "ndjson", "--hostname", "gitlab.com"];

const READ_ALL = [...READ, "--paginate"];

const POST = ["api", "--method", "POST", "--output", "ndjson", "--hostname", "gitlab.com"];

const PUT = ["api", "--method", "PUT", "--output", "ndjson", "--hostname", "gitlab.com"];

const FROM_STDIN = ["--input", "-"];

const MR = "projects/acme%2Fshop/merge_requests/12";

const DISCUSSIONS = [...READ_ALL, `${MR}/discussions?per_page=100`];

const DRAFTS = [...READ_ALL, `${MR}/draft_notes?per_page=100`];

const ACCOUNT = [...READ, "user"];

const READS = [[...READ, MR], DISCUSSIONS, DRAFTS];

const BEFORE_DRAFTS = [[...READ, MR], [...READ, MR], ACCOUNT, DRAFTS, [...READ_ALL, `${MR}/diffs?per_page=100`]];

const DRAFT = [...POST, `${MR}/draft_notes`, ...FROM_STDIN];

const PUBLISH = [...POST, `${MR}/draft_notes/bulk_publish`];

const SUMMARY = [...POST, `${MR}/notes`, ...FROM_STDIN];

const MERGE_REQUEST = "merge request: #12 Add div (open), gitlab gitlab.com, project 4242, tenant default";

const NOTE = "<sub>👎 If you do not want this finding again, react with 👎; you can reply with the reason.</sub>";

const DIV = "export const div = (x: number, y: number) => x / y;";

const MOD = "export const mod = (x: number, y: number) => x % y;";

const A_DIFF: FakeDiffFields = { diff: `@@ -1 +1,2 @@\n export const a = 1;\n+${DIV}\n` };

const B_DIFF: FakeDiffFields = {
  old_path: "src/b.ts",
  new_path: "src/b.ts",
  new_file: true,
  diff: `@@ -0,0 +1 @@\n+${MOD}\n`,
};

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

const JUDGED = [{ text: "done" }, { text: JSON.stringify(labels) }];

const NO_MODEL: Parameters<typeof mockClient>[0] = [];

const AGAIN = "run again: what is already written is not written a second time";

const UNWRITTEN =
  "⚠️ Findings whose comment may be missing here, because writing it failed: 1. The output of the review run lists them.";

const HELD =
  "the account glab is signed in to gitlab.com with has 1 draft comment on merge request 12 that Kerpeten did not write and that is not published yet; Kerpeten publishes its line comments together, and GitLab would publish that draft with them: publish or delete it on the page of the merge request and run again, or run Kerpeten with another account";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function short(commitId: string): string {
  return commitId.slice(0, 12);
}

/** A repository on the branch `feature`, one commit after `base` on `main`, whose remote `origin` is on gitlab.com. */
function repo(): { dir: string; base: string; head: string } {
  const dir = tempRepo("kerpeten-cli-gitlab-write-repo-");

  dirs.push(dir);
  sh(dir, ["remote", "add", "origin", GITLAB_ORIGIN]);
  write(dir, { "src/a.ts": "export const a = 1;\n", ".kerpeten.yml": CONFIG });

  const base = commit(dir, "base");

  sh(dir, ["checkout", "-q", "-b", "feature", base]);
  write(dir, { "src/a.ts": `export const a = 1;\n${DIV}\n` });

  return { dir, base, head: commit(dir, "add div") };
}

/**
 * Commits `src/b.ts` with a modulo helper on the branch of `dir` and pushes it to the fake GitLab in `bin`: the merge
 * request is at the new commit from now on, and its diff holds the new file too. Gives that commit.
 */
function pushModulo(dir: string, bin: string): string {
  write(dir, { "src/b.ts": `${MOD}\n` });

  const head = commit(dir, "add mod\n\nThe remainder of a division.");

  pushToGitLab(bin, head, [A_DIFF, B_DIFF]);

  return head;
}

/** A draft the account has on the merge request and did not publish, with the text `note`. */
function pendingDraft(id: number, note: string): FakeDraft {
  return { id, author_id: 1, merge_request_id: 576428090, note, line_code: null, position: null };
}

/**
 * Runs the command in `cwd` with the fake GitLab first on the PATH, and a fake gh without answers beside it. With
 * `bin`, the folder of an earlier run, the GitLab of that run is used as that run left it; without it a new one
 * starts with merge request 12 at `head`, whose diff is the one file of the repository unless `diffs` are given, with
 * `rules`, with the `discussions` and with the `drafts` of the account. A run whose scripts are left out reviews and
 * judges the one finding of `src/a.ts`.
 */
async function run(
  cwd: string,
  argv: string[],
  options: {
    head?: string;
    base?: string;
    rules?: FakeGitLabRules;
    diffs?: readonly FakeDiffFields[];
    discussions?: readonly FakeDiscussion[];
    drafts?: readonly FakeDraft[];
    bin?: string;
    script?: Parameters<typeof mockClient>[0];
    judgeScript?: Parameters<typeof mockClient>[0];
  } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  let bin = options.bin;
  const reviewerMock = mockClient(options.script ?? REVIEW);
  const judgeMock = mockClient(options.judgeScript ?? JUDGED);
  let created = 0;

  if (bin === undefined) {
    bin = mkdtempSync(join(tmpdir(), "kerpeten-cli-gitlab-write-"));
    dirs.push(bin);

    fakeGitLab(bin, {
      mergeRequest: mergeRequestJson({
        ...(options.head === undefined ? {} : { sha: options.head }),
        ...(options.base === undefined ? {} : { baseSha: options.base }),
      }),
      diffs: options.diffs ?? [A_DIFF],
      ...(options.rules === undefined ? {} : { rules: options.rules }),
      ...(options.discussions === undefined ? {} : { discussions: options.discussions }),
      ...(options.drafts === undefined ? {} : { drafts: options.drafts }),
    });

    fakeCli(bin, "gh", {});
  }

  const before = gitLab(bin).calls.length;

  const code = await KerpetenApp.run(
    {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: { ...ENV, PATH: `${bin}:${process.env.PATH ?? ""}` },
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
    modelCalls: reviewerMock.calls.length + judgeMock.calls.length,
    glabCalls: gitLab(bin)
      .calls.slice(before)
      .map((call) => call.args),
  };
}

/** The lines of stderr that the command reports itself, without the lines of the log. */
function reported(err: string): string[] {
  return err.split("\n").filter((line) => line.startsWith("kerpeten review: "));
}

/** The method and the end of the path of every call of the fake glab in `bin` that wrote, in order. */
function writes(bin: string): string[] {
  return gitLabWrites(bin).map((call) => {
    const path = call.args.find((arg) => arg.startsWith(MR)) ?? "";

    return `${call.args[call.args.indexOf("--method") + 1]} ${path.slice(MR.length + 1)}`;
  });
}

/** The text of the line comment of the finding of `src/a.ts`, reviewed at `head`. */
function lineBody(head: string): string {
  return `🔴 **P0** · 🐛 Bug\n\n**Division by zero**\n\ny can be 0\n\n---\n\n**🔧 Fix**\n\nThrow when y is 0.\n\n---\n\n${NOTE}\n<!-- kerpeten:finding v1 head=${head} file=c3JjL2EudHM lines=2-2 -->`;
}

/** The text of a summary comment that ends with the marker of the last reviewed commit `head`. */
function summaryOf(head: string, text = "A summary of an earlier run."): string {
  return `## Kerpeten review\n\n${text}\n\n<!-- kerpeten:summary v1 head=${head} -->`;
}

describe("kerpeten review --mr on a GitLab repository: the comments are written to the merge request", () => {
  test("writes the line comment as a draft it publishes and the summary note, after the reads and the models, and shows their refs", async () => {
    const { dir, base, head } = repo();
    const result = await run(dir, ["review", "--mr", "12"], { head, base });

    expect(result.err).not.toContain(" ERROR ");
    expect(result.code).toBe(ExitCode.OK);
    expect(result.modelCalls).toBeGreaterThan(0);

    expect(result.lines.slice(0, 8)).toEqual([
      MERGE_REQUEST,
      `review: ${short(base)}..${short(head)}, 1 changed files, prompt reviewer v4`,
      "scope: full",
      "findings: 1",
      "comment plan: 1 line comments, 0 in the summary, 0 already written, 0 stored",
      "comments written: 1 line comments, summary comment gitlab:note/3003",
      "- src/a.ts:2-2 [bug] Division by zero",
      "  verdict verified, impact broken_core, trigger normal, fix_effort easy, origin introduced, priority P0, score 90, action inline, comment_ref gitlab:note/3002",
    ]);

    const summaryBody = [
      "## Kerpeten review",
      `Reviewed commit ${head}. Line comments in this run: 1.`,
      `<!-- kerpeten:summary v1 head=${head} -->`,
    ].join("\n\n");

    expect(result.glabCalls).toEqual([...READS, ...BEFORE_DRAFTS, DRAFT, PUBLISH, DISCUSSIONS, SUMMARY]);

    expect(gitLabWrites(result.bin).map((call) => (call.input === undefined ? null : JSON.parse(call.input)))).toEqual([
      {
        note: lineBody(head),
        position: {
          base_sha: base,
          start_sha: "c".repeat(40),
          head_sha: head,
          position_type: "text",
          old_path: "src/a.ts",
          new_path: "src/a.ts",
          new_line: 2,
        },
      },
      null,
      { body: summaryBody },
    ]);

    expect(gitLabNotes(result.bin).map((note) => [note.id, note.type, note.author.username, note.body])).toEqual([
      [3002, "DiffNote", FakeGitLab.USER, lineBody(head)],
      [3003, null, FakeGitLab.USER, summaryBody],
    ]);

    expect(gitLab(result.bin).drafts).toEqual([]);
    expect(ghCalls(result.bin)).toEqual([]);
    expect(reported(result.err)).toEqual([]);

    expect(result.err).toContain(
      '"comments written" command=review line_comments=1 refused=0 failed=0 summary=created summary_ref=gitlab:note/3003',
    );
  });

  test("--json gives every written finding and comment its comment_ref", async () => {
    const { dir, base, head } = repo();
    const result = await run(dir, ["review", "--mr", "12", "--json"], { head, base });

    expect(result.code).toBe(ExitCode.OK);

    const printed = JSON.parse(result.out);

    expect(printed.merge_request).toEqual(
      expect.objectContaining({ platform: { kind: "gitlab", host: "gitlab.com" }, mr: 12, head_sha: head }),
    );

    expect(
      printed.findings.map((item: { action: string; comment_ref?: string }) => [item.action, item.comment_ref]),
    ).toEqual([["inline", "gitlab:note/3002"]]);

    expect(printed.comment_plan.line_comments.map((comment: { comment_ref: string }) => comment.comment_ref)).toEqual([
      "gitlab:note/3002",
    ]);

    expect(printed.comment_plan.summary.comment_ref).toBe("gitlab:note/3003");
    expect(printed.comment_plan.summary.body).toBe(gitLabNotes(result.bin)[1]?.body ?? "");
  });

  test("a second run at the same commit calls no model and writes nothing: it reads the account, says that nothing is new and ends with 0", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });
    const before = gitLab(first.bin);

    const second = await run(dir, ["review", "--mr", "12"], {
      bin: first.bin,
      script: NO_MODEL,
      judgeScript: NO_MODEL,
    });

    expect(second.code).toBe(ExitCode.OK);
    expect(second.modelCalls).toBe(0);

    expect(second.lines).toEqual([
      MERGE_REQUEST,
      `review: ${short(head)}..${short(head)}, 0 changed files, prompt reviewer v4`,
      `scope: nothing new since last reviewed commit ${short(head)}; --full reviews the whole merge request again`,
      "findings: 0",
      "tool calls: 0",
      "judge tool calls: 0",
    ]);

    expect(second.glabCalls).toEqual([...READS, ACCOUNT]);
    expect(gitLabWrites(first.bin).length).toBe(3);
    expect(gitLab(first.bin).discussions).toEqual(before.discussions);
    expect(reported(second.err)).toEqual([]);
  });

  test("a second run after a new commit is incremental: the reviewer gets only the new diff, the new line comment is published and the same summary note is updated", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });

    expect(first.code).toBe(ExitCode.OK);
    expect(first.glabCalls.slice(0, 4)).not.toContainEqual(ACCOUNT);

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
      "comments written: 1 line comments, summary comment gitlab:note/3003",
    ]);

    const prompt = promptText(second.reviewerCalls[0]);

    expect(prompt).toContain(`+${MOD}`);
    expect(prompt).not.toContain("+export const div");
    expect(prompt).toContain(`This merge request was reviewed before, up to commit ${head}.`);

    expect(second.glabCalls).toEqual([
      ...READS,
      ACCOUNT,
      ...BEFORE_DRAFTS,
      DRAFT,
      PUBLISH,
      DISCUSSIONS,
      [...PUT, `${MR}/notes/3003`, ...FROM_STDIN],
    ]);

    expect(gitLabNotes(first.bin).map((note) => [note.id, note.type])).toEqual([
      [3002, "DiffNote"],
      [3003, null],
      [3005, "DiffNote"],
    ]);

    expect(gitLabNotes(first.bin)[1]?.body).toBe(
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

  test("a run of the whole change again, with --full, writes no line comment twice and updates the same summary note", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });
    const second = await run(dir, ["review", "--mr", "12", "--full"], { bin: first.bin });

    expect(second.code).toBe(ExitCode.OK);

    expect(second.lines.slice(4, 8)).toEqual([
      "comment plan: 0 line comments, 0 in the summary, 1 already written, 0 stored",
      "comments written: 0 line comments, summary comment gitlab:note/3003",
      "- src/a.ts:2-2 [bug] Division by zero",
      "  verdict verified, impact broken_core, trigger normal, fix_effort easy, origin introduced, priority P0, score 90, action suppressed_duplicate",
    ]);

    expect(second.glabCalls).toEqual([...READS, [...READ, MR], [...PUT, `${MR}/notes/3003`, ...FROM_STDIN]]);
    expect(gitLabNotes(first.bin).map((note) => note.id)).toEqual([3002, 3003]);
  });

  test("a mention, a reference and a quick action a model wrote reach the merge request as code", async () => {
    const { dir, base, head } = repo();
    const acting = { ...finding, title: "@ada broke !12", body: "/close\ncc @acme/reviewers, see #7 and ~bug" };
    const script = [{ text: "done" }, { text: JSON.stringify({ findings: [acting] }) }];
    const result = await run(dir, ["review", "--mr", "12"], { head, base, script });

    expect(result.code).toBe(ExitCode.OK);

    const body = gitLabNotes(result.bin)[0]?.body ?? "";

    expect(body).toStartWith(
      "🔴 **P0** · 🐛 Bug\n\n**`@ada` broke `!12`**\n\n`/close`\ncc `@acme/reviewers`, see `#7` and `~bug`\n\n",
    );

    expect(body.split("\n").filter((line) => /^\s*\//.test(line))).toEqual([]);
    expect(body.replace(/`[^`]*`/g, "")).not.toMatch(/@\w|#\d|!\d|~\w/);
  });
});

describe("kerpeten review --mr on a GitLab repository: a comment that cannot be written", () => {
  test("a line comment GitLab finds no place for goes to the summary, with the summary's ref, and the review ends with 0", async () => {
    const { dir, base, head } = repo();
    const result = await run(dir, ["review", "--mr", "12"], { head, base, rules: { unplacedLines: [2] } });

    expect(result.code).toBe(ExitCode.OK);

    expect(result.lines.slice(4, 8)).toEqual([
      "comment plan: 0 line comments, 1 in the summary, 0 already written, 0 stored",
      "comments written: 0 line comments, summary comment gitlab:note/3002",
      "- src/a.ts:2-2 [bug] Division by zero",
      "  verdict verified, impact broken_core, trigger normal, fix_effort easy, origin introduced, priority P0, score 90, action summary, comment_ref gitlab:note/3002",
    ]);

    expect(writes(result.bin)).toEqual(["POST draft_notes", "DELETE draft_notes/3001", "POST notes"]);
    expect(gitLab(result.bin).drafts).toEqual([]);

    expect(gitLabNotes(result.bin).map((note) => note.type)).toEqual([null]);
    expect(gitLabNotes(result.bin)[0]?.body).toContain("Line comments in this run: 0.");

    expect(gitLabNotes(result.bin)[0]?.body).toContain(
      "### 🔴 P0 · Division by zero\n\n`src/a.ts:2` · 🐛 Bug\n\ny can be 0",
    );

    expect(reported(result.err)).toEqual([]);

    expect(result.err).toContain(
      'WARN "line comment refused, its finding goes to the summary" command=review place=src/a.ts:2 reason="GitLab did not find these lines in the diff of the merge request"',
    );
  });

  test("a finding on a file GitLab shows collapsed goes to the summary without a draft", async () => {
    const { dir, base, head } = repo();
    const diffs = [{ diff: "", collapsed: true }];
    const result = await run(dir, ["review", "--mr", "12"], { head, base, diffs });

    expect(result.code).toBe(ExitCode.OK);
    expect(result.out).toContain("comments written: 0 line comments, summary comment gitlab:note/3001");
    expect(writes(result.bin)).toEqual(["POST notes"]);

    expect(result.err).toContain(
      'reason="GitLab shows the diff of the file collapsed or as too large, so it gives no lines to comment on"',
    );
  });

  test("a publish that fails leaves the finding stored: one line on stderr says what is not known, the summary counts it and keeps the base as the last reviewed commit, and the review ends with 1", async () => {
    const { dir, base, head } = repo();
    const rules = { publish: FakeGitLab.BARE_500 };
    const result = await run(dir, ["review", "--mr", "12"], { head, base, rules });

    expect(result.code).toBe(ExitCode.FAILED);

    expect(result.lines.slice(4, 8)).toEqual([
      "comment plan: 0 line comments, 0 in the summary, 0 already written, 1 stored",
      "comments written: 0 line comments, summary comment gitlab:note/3002",
      "- src/a.ts:2-2 [bug] Division by zero",
      "  verdict verified, impact broken_core, trigger normal, fix_effort easy, origin introduced, priority P0, score 90, action stored",
    ]);

    expect(reported(result.err)).toEqual([
      `kerpeten review: line comment on src/a.ts:2: it is not known whether GitLab wrote it: glab api failed (exit 1): glab: 500; ${AGAIN}`,
    ]);

    expect(gitLabNotes(result.bin).map((note) => note.body)).toEqual([
      [
        "## Kerpeten review",
        `Reviewed commit ${head}. Line comments in this run: 0.`,
        UNWRITTEN,
        `<!-- kerpeten:summary v1 head=${base} -->`,
      ].join("\n\n"),
    ]);

    expect(writes(result.bin)).toEqual(["POST draft_notes", "POST draft_notes/bulk_publish", "POST notes"]);
  });

  test("a draft GitLab refuses is not written for sure: the line on stderr says so, nothing is published, and the review ends with 1", async () => {
    const { dir, base, head } = repo();
    const rules = { failedLines: { 2: FakeGitLab.refusal(403, "Forbidden") } };
    const result = await run(dir, ["review", "--mr", "12"], { head, base, rules });

    expect(result.code).toBe(ExitCode.FAILED);

    expect(reported(result.err)).toEqual([
      "kerpeten review: line comment on src/a.ts:2: not written: GitLab does not let the account glab is signed in to gitlab.com with do this (HTTP 403): 403 Forbidden",
    ]);

    expect(writes(result.bin)).toEqual(["POST draft_notes", "POST notes"]);
    expect(gitLabNotes(result.bin).map((note) => note.type)).toEqual([null]);
  });

  test("a summary note of another account that GitLab does not let this account change is left: a new summary is written", async () => {
    const { dir, base, head } = repo();
    const theirs = generalNote(77, summaryOf("c".repeat(40), "Their review."), "another-account");

    const result = await run(dir, ["review", "--mr", "12"], {
      head,
      base,
      discussions: [theirs],
      rules: { foreignNotes: [77] },
    });

    expect(result.code).toBe(ExitCode.OK);

    expect(result.lines[2]).toBe(
      "scope: full, fallback: the summary comment that is there was written by another account",
    );

    expect(result.out).toContain("comments written: 1 line comments, summary comment gitlab:note/3003");
    expect(reported(result.err)).toEqual([]);

    expect(result.err).toContain(
      'WARN "summary comment cannot be updated by this account, another one is written" command=review comment=gitlab:note/77 reason="not written: GitLab does not let the account glab is signed in to gitlab.com with do this (HTTP 403): 403 Forbidden"',
    );

    expect(writes(result.bin)).toEqual([
      "POST draft_notes",
      "POST draft_notes/bulk_publish",
      "PUT notes/77",
      "POST notes",
    ]);

    expect(gitLabNotes(result.bin).map((note) => [note.id, note.author.username])).toEqual([
      [77, "another-account"],
      [3002, FakeGitLab.USER],
      [3003, FakeGitLab.USER],
    ]);

    expect(gitLab(result.bin).discussions[0]).toEqual(theirs);
  });
});

describe("kerpeten review --mr on a GitLab repository: a review that writes nothing at all", () => {
  test("a merge request that got a new commit during the review gets no comment: it is read once more before the write, one line says so, and the review ends with 1", async () => {
    const { dir, base, head } = repo();
    const moved = "d".repeat(40);
    const result = await run(dir, ["review", "--mr", "12"], { head, base, rules: { movesTo: moved } });

    expect(result.code).toBe(ExitCode.FAILED);

    expect(reported(result.err)).toEqual([
      `kerpeten review: no comment was written: merge request 12 moved to commit ${moved} during the review, which is of commit ${head}; run again to review the new commit`,
    ]);

    expect(result.out).not.toContain("comment_ref");
    expect(result.glabCalls).toEqual([...READS, [...READ, MR]]);
    expect(gitLabWrites(result.bin)).toEqual([]);
  });

  test("a draft comment the account wrote itself stops the review before any model call, as a wrong input that says what to do, and the draft is not touched", async () => {
    const { dir, base, head } = repo();
    const drafts = [pendingDraft(71, "My own half-written review.")];

    const result = await run(dir, ["review", "--mr", "12"], {
      head,
      base,
      drafts,
      script: NO_MODEL,
      judgeScript: NO_MODEL,
    });

    expect(result.code).toBe(ExitCode.USAGE);
    expect(reported(result.err)).toEqual([`kerpeten review: --mr 12: ${HELD}`]);
    expect(result.out).toBe("");
    expect(result.modelCalls).toBe(0);
    expect(result.glabCalls).toEqual(READS);
    expect(gitLab(result.bin).drafts).toEqual(drafts);
  });

  test("a draft an earlier run of Kerpeten left stops nothing: it is deleted before the new drafts are made", async () => {
    const { dir, base, head } = repo();
    const drafts = [pendingDraft(71, lineBody("e".repeat(40)))];
    const result = await run(dir, ["review", "--mr", "12"], { head, base, drafts });

    expect(result.code).toBe(ExitCode.OK);

    expect(writes(result.bin)).toEqual([
      "DELETE draft_notes/71",
      "POST draft_notes",
      "POST draft_notes/bulk_publish",
      "POST notes",
    ]);

    expect(gitLabNotes(result.bin).map((note) => note.body)).toEqual([lineBody(head), expect.any(String)]);
  });

  test("uncommitted changes stop the review before the drafts of the account are read", async () => {
    const { dir, base, head } = repo();

    write(dir, { "src/a.ts": "export const a = 2;\n" });

    const result = await run(dir, ["review", "--mr", "12"], { head, base, script: NO_MODEL, judgeScript: NO_MODEL });

    expect(result.code).toBe(ExitCode.USAGE);
    expect(result.modelCalls).toBe(0);
    expect(result.glabCalls).toEqual([[...READ, MR]]);
  });

  test("--dry-run --mr writes nothing: glab only reads, the drafts of the account are not asked for and stop nothing, and no finding has a comment_ref", async () => {
    const { dir, base, head } = repo();
    const drafts = [pendingDraft(71, "My own half-written review.")];
    const result = await run(dir, ["review", "--dry-run", "--mr", "12"], { head, base, drafts });

    expect(result.code).toBe(ExitCode.OK);

    expect(result.lines.slice(2, 7)).toEqual([
      "scope: full",
      "findings: 1",
      "comment plan: 1 line comments, 0 in the summary, 0 already written, 0 stored",
      "- src/a.ts:2-2 [bug] Division by zero",
      "  verdict verified, impact broken_core, trigger normal, fix_effort easy, origin introduced, priority P0, score 90, action inline",
    ]);

    expect(result.glabCalls).toEqual([[...READ, MR], DISCUSSIONS]);
    expect(gitLabWrites(result.bin)).toEqual([]);
    expect(gitLab(result.bin).drafts).toEqual(drafts);
    expect(gitLab(result.bin).discussions).toEqual([]);
    expect(result.out).not.toContain("comment_ref");
    expect(result.out).not.toContain("comments written");
  });
});
