import { afterEach, describe, expect, test } from "bun:test";
import { WorkflowEnd } from "@kerpetensh/harness-kit";
import type { KerpetenConfig } from "../../../../src/capability/config/types/config.ts";
import { PlatformChoice } from "../../../../src/capability/platform/PlatformChoice.ts";
import { PlatformError } from "../../../../src/capability/platform/PlatformError.ts";
import { findingCommentMarker, summaryCommentMarker } from "../../../../src/layer/comment/comment-utils.ts";
import type { WrittenComment } from "../../../../src/layer/comment/types/comment.ts";
import { ChangeStep } from "../../../../src/workflow/review/step/ChangeStep.ts";
import { ReviewScopeStep } from "../../../../src/workflow/review/step/ReviewScopeStep.ts";
import type { ReviewedMergeRequest, ReviewInput } from "../../../../src/workflow/review/types/review-workflow.ts";
import { runStep } from "../../../app/app-utils.ts";
import { commit, sh, tempRepo, write } from "../../../capability/git/git-utils.ts";
import { capturingLogger } from "../../../harnesses/harnesses-utils.ts";
import { GivenPlatformChoice } from "../GivenPlatformChoice.ts";
import { changed, cleanDirs, config, dirs, reviewComponent, runValues } from "../review-utils.ts";

afterEach(cleanDirs);

const ME = "the-user";

const SUMMARY_REF = "github:issue_comment/900";

/**
 * A repository whose branch `feature` has two commits after `base` on `main`: `first` adds `src/a.ts`, `second`
 * changes it and adds `src/b.ts`. HEAD is `second`.
 */
function branch(): { repo: string; base: string; first: string; second: string } {
  const repo = tempRepo("kerpeten-scope-");

  dirs.push(repo);
  write(repo, { "README.md": "x\n" });

  const base = commit(repo, "base");

  sh(repo, ["checkout", "-q", "-b", "feature"]);
  write(repo, { "src/a.ts": "export const a = 1;\n" });

  const first = commit(repo, "add a");

  write(repo, { "src/a.ts": "export const a = 2;\n", "src/b.ts": "export const b = 1;\n" });

  const second = commit(repo, "change a, add b\n\nThe second commit.");

  return { repo, base, first, second };
}

/** A summary comment of Kerpeten in the conversation, written by `author`, whose marker names `sha`. */
function summary(sha: string, author: string | null = ME, ref = SUMMARY_REF): WrittenComment {
  return { kind: "general", mark: summaryCommentMarker(sha).mark, ref, author };
}

/**
 * Runs the scope flow step for a review of pull request 12 of `repo`, whose base commit on the platform is
 * `baseSha`, with the comments `written` on it and with `login` as the account of the run. Gives what the flow step
 * added or ended with, the reads of the account and the log lines.
 */
async function scope(
  repo: string,
  baseSha: string,
  written: readonly WrittenComment[],
  options: { login?: string | Error; full?: boolean; config?: KerpetenConfig } = { login: ME },
) {
  const head = sh(repo, ["rev-parse", "HEAD"]);
  const captured = capturingLogger();

  const mergeRequest: ReviewedMergeRequest = {
    kind: "github",
    host: "github.com",
    projectId: "4242",
    number: 12,
    title: "Add a and b",
    description: "",
    state: "open",
    headSha: head,
    baseSha,
    baseRef: "main",
    tenant: "default",
  };

  const input: ReviewInput = {
    repo,
    target: { mergeRequest, targetSha: baseSha, baseSha: sh(repo, ["merge-base", baseSha, head]) },
    configSource: { from: "base", targetSha: baseSha, changed: false },
    pathEnv: process.env.PATH ?? "",
    ...runValues(),
    ...(options.full === undefined ? {} : { full: options.full }),
    ...(options.config === undefined ? {} : { config: options.config }),
    log: captured.log,
  };

  const before = input;
  const read = await runStep(await reviewComponent(ChangeStep), before);

  if (read instanceof WorkflowEnd) throw new Error("the change is empty");

  const choice = new GivenPlatformChoice(undefined, undefined, options.login);

  const added = await runStep(
    await reviewComponent(ReviewScopeStep),
    { ...before, ...read, written },
    { give: (run) => run.give(PlatformChoice, choice) },
  );

  return { added, change: read.change, head, accountReads: choice.accountReads, lines: captured.lines };
}

/** What the flow step added, when it did not end the review. */
function reviewed(added: Awaited<ReturnType<typeof scope>>["added"]) {
  if (added instanceof WorkflowEnd) throw new Error("the review ended at the scope flow step");

  return added.reviewed;
}

/** The result the flow step ended the review with. */
function ended(added: Awaited<ReturnType<typeof scope>>["added"]) {
  if (!(added instanceof WorkflowEnd)) throw new Error("the review did not end at the scope flow step");

  return added.result;
}

describe("review scope flow step: the whole change", () => {
  test("a review of no merge request covers the whole change and asks the platform for nothing", async () => {
    const { repo, base } = branch();
    const state = await changed(repo);
    const choice = new GivenPlatformChoice(undefined, undefined, ME);

    const added = await runStep(await reviewComponent(ReviewScopeStep), state, {
      give: (run) => run.give(PlatformChoice, choice),
    });

    expect(reviewed(added)).toEqual({
      scope: { kind: "full" },
      fromSha: base,
      patch: state.change.patch,
      files: state.change.files,
      changedFiles: ["src/a.ts", "src/b.ts"],
      skippedFiles: [],
      commitMessages: "",
    });

    expect(choice.accountReads).toBe(0);
  });

  test("a merge request without a summary comment of Kerpeten gets its first review: the whole change, and no account is read", async () => {
    const { repo, base } = branch();
    const { added, change, accountReads } = await scope(repo, base, []);

    expect(reviewed(added)).toEqual({
      scope: { kind: "full" },
      fromSha: base,
      patch: change.patch,
      files: change.files,
      changedFiles: change.changedFiles,
      skippedFiles: [],
      commitMessages: "",
    });

    expect(accountReads).toBe(0);
  });

  test("--full covers the whole change although a last reviewed commit is there, without a reason and without reading the account", async () => {
    const { repo, base, first } = branch();
    const { added, change, accountReads, lines } = await scope(repo, base, [summary(first)], { login: ME, full: true });

    expect(reviewed(added).scope).toEqual({ kind: "full" });
    expect(reviewed(added).patch).toBe(change.patch);
    expect(accountReads).toBe(0);

    expect(lines.filter((line) => line.message === "review scope").map((line) => line.fields)).toEqual([
      { scope: "full", why: "--full" },
    ]);
  });

  test("the marker of the summary in the body of a review or on a line comment does not count: only a comment of the conversation is a summary comment", async () => {
    const { repo, base, first } = branch();

    const copies = [
      summary(first, ME, "github:review/6"),
      { ...summary(first, ME, "github:review_comment/7"), kind: "line" as const },
      { ...summary(first), mark: findingCommentMarker(first, "src/a.ts", 1, 1).mark },
    ];

    const { added, accountReads } = await scope(repo, base, copies);

    expect(reviewed(added).scope).toEqual({ kind: "full" });
    expect(accountReads).toBe(0);
  });
});

describe("review scope flow step: the commits after the last reviewed one", () => {
  test("a summary comment of the run's own account names the last reviewed commit: the review is of the diff from it to the head, with the messages of the commits after it", async () => {
    const { repo, base, first, second } = branch();
    const { added, change, accountReads, lines } = await scope(repo, base, [summary(first)]);
    const part = reviewed(added);

    expect(part.scope).toEqual({ kind: "incremental", fromSha: first });
    expect(part.fromSha).toBe(first);
    expect(part.changedFiles).toEqual(["src/a.ts", "src/b.ts"]);
    expect(part.commitMessages).toBe("change a, add b\n\nThe second commit.");
    expect(part.patch).toContain("-export const a = 1;\n+export const a = 2;\n");
    expect(part.patch).toContain("+export const b = 1;\n");
    expect(part.patch).not.toBe(change.patch);
    expect(change.patch).toContain("new file mode 100644\nindex 0000000..");
    expect(part.patch.match(/^new file mode/gm)?.length).toBe(1);
    expect(change.patch.match(/^new file mode/gm)?.length).toBe(2);
    expect(accountReads).toBe(1);

    expect(lines.filter((line) => line.message === "review scope").map((line) => line.fields)).toEqual([
      { scope: "incremental", from: first, files: 2, skipped_files: 0 },
    ]);

    expect(change.headSha).toBe(second);
  });

  test("the change filter takes the mechanical files out of the diff of the new commits, and the skipped files are those of the new commits: a file only an earlier commit changed is not named again", async () => {
    const repo = tempRepo("kerpeten-scope-");

    dirs.push(repo);
    write(repo, { "README.md": "x\n" });

    const base = commit(repo, "base");

    sh(repo, ["checkout", "-q", "-b", "feature"]);
    write(repo, { "src/a.ts": "export const a = 1;\n", "logo.png": new Uint8Array([1, 0, 2]), "docs/api.md": "api\n" });

    const first = commit(repo, "add a, a logo and a document");

    write(repo, { "src/a.ts": "export const a = 2;\n", "bun.lock": "lock v2\n", "docs/more.md": "more\n" });
    commit(repo, "change a, the lock file and the documents");

    const { added, change, lines } = await scope(repo, base, [summary(first)], {
      login: ME,
      config: config('ignore: ["docs/**"]\n'),
    });

    const part = reviewed(added);

    expect(change.changedFiles).toEqual(["src/a.ts"]);

    expect(change.skippedFiles).toEqual([
      { path: "bun.lock", rule: "lockfile" },
      { path: "docs/api.md", rule: "ignore", pattern: "docs/**" },
      { path: "docs/more.md", rule: "ignore", pattern: "docs/**" },
      { path: "logo.png", rule: "binary" },
    ]);

    expect(part.scope).toEqual({ kind: "incremental", fromSha: first });
    expect(part.changedFiles).toEqual(["src/a.ts"]);

    expect(part.skippedFiles).toEqual([
      { path: "bun.lock", rule: "lockfile" },
      { path: "docs/more.md", rule: "ignore", pattern: "docs/**" },
    ]);

    expect(part.patch).toContain("-export const a = 1;\n+export const a = 2;\n");
    expect(part.patch).not.toContain("bun.lock");
    expect(part.patch).not.toContain("docs/");

    expect(lines.filter((line) => line.message === "review scope").map((line) => line.fields)).toEqual([
      { scope: "incremental", from: first, files: 1, skipped_files: 2 },
    ]);
  });

  test("include brings a mechanical file of the new commits back into the review", async () => {
    const { repo, base, second } = branch();

    write(repo, { "bun.lock": "lock v2\n" });
    commit(repo, "the lock file");

    const part = reviewed(
      (await scope(repo, base, [summary(second)], { login: ME, config: config('include: ["bun.lock"]\n') })).added,
    );

    expect(part.changedFiles).toEqual(["bun.lock"]);
    expect(part.skippedFiles).toEqual([]);
    expect(part.patch).toContain("+lock v2");
  });

  test("somebody else's summary comment is passed over, whatever its marker says: the first summary comment of the run's own account counts, and upper or lower case makes no other account", async () => {
    const { repo, base, first, second } = branch();

    const written = [
      summary(second, "somebody-else", "github:issue_comment/1"),
      summary(second, null, "github:issue_comment/2"),
      summary(first, "The-User", "github:issue_comment/3"),
      summary(second, ME, "github:issue_comment/4"),
    ];

    const { added, accountReads } = await scope(repo, base, written);

    expect(reviewed(added).scope).toEqual({ kind: "incremental", fromSha: first });
    expect(accountReads).toBe(1);
  });

  test("a last reviewed commit that is the head ends the review with an empty result: nothing is new", async () => {
    const { repo, base, second } = branch();
    const { added, lines } = await scope(repo, base, [summary(second)]);
    const result = ended(added);

    expect(result.scope).toEqual({ kind: "incremental", fromSha: second });
    expect(result.headSha).toBe(second);
    expect(result.baseSha).toBe(base);
    expect(result.changedFiles).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.usage).toEqual([]);
    expect(result.mergeRequest?.number).toBe(12);
    expect("commentPlan" in result).toBe(false);
    expect("unwritten" in result).toBe(false);
    expect(lines.map((line) => line.message)).toContain("nothing new since the last reviewed commit");
  });

  test("new commits whose every file is skipped end the review with an empty result of the incremental scope, which lists those files", async () => {
    const { repo, base, second } = branch();

    write(repo, { "bun.lock": "lock v2\n" });

    const head = commit(repo, "only the lock file");
    const { added, lines } = await scope(repo, base, [summary(second)]);
    const result = ended(added);

    expect(result.scope).toEqual({ kind: "incremental", fromSha: second });
    expect(result.headSha).toBe(head);
    expect(result.changedFiles).toEqual([]);
    expect(result.skippedFiles).toEqual([{ path: "bun.lock", rule: "lockfile" }]);
    expect(result.findings).toEqual([]);
    expect(result.usage).toEqual([]);

    expect(lines.filter((line) => line.message === "nothing to review").map((line) => line.fields)).toEqual([
      { from: second, head, skipped_files: 1 },
    ]);
  });

  test("new commits that change no file at all end the review with an empty result and no skipped file", async () => {
    const { repo, base, second } = branch();
    const head = commit(repo, "an empty commit");
    const result = ended((await scope(repo, base, [summary(second)])).added);

    expect(result.scope).toEqual({ kind: "incremental", fromSha: second });
    expect(result.headSha).toBe(head);
    expect(result.changedFiles).toEqual([]);
    expect(result.skippedFiles).toEqual([]);
  });

  test("a review with nothing new has no skipped file, whatever the whole change skips", async () => {
    const { repo, base } = branch();

    write(repo, { "bun.lock": "lock v2\n" });

    const head = commit(repo, "the lock file");
    const { added, change } = await scope(repo, base, [summary(head)]);
    const result = ended(added);

    expect(change.skippedFiles).toEqual([{ path: "bun.lock", rule: "lockfile" }]);
    expect(result.scope).toEqual({ kind: "incremental", fromSha: head });
    expect(result.skippedFiles).toEqual([]);
    expect(result.changedFiles).toEqual([]);
  });
});

describe("review scope flow step: the whole change again, with the reason", () => {
  test("summary comments of other accounts only: other_account, and no last reviewed commit is taken from them", async () => {
    const { repo, base, first, second } = branch();
    const written = [summary(first, "somebody-else"), summary(second, null, "github:issue_comment/2")];
    const { added, change, accountReads, lines } = await scope(repo, base, written);

    expect(reviewed(added)).toEqual({
      scope: { kind: "full", fallback: "other_account" },
      fromSha: base,
      patch: change.patch,
      files: change.files,
      changedFiles: change.changedFiles,
      skippedFiles: [],
      commitMessages: "",
    });

    expect(accountReads).toBe(1);

    expect(lines.filter((line) => line.level === "warn").map((line) => [line.message, line.fields])).toEqual([
      ["review scope: the whole change, not only the new commits", { scope: "full", fallback: "other_account" }],
    ]);
  });

  test("an account that cannot be read: account_unknown, with what the platform said in the log", async () => {
    const { repo, base, first } = branch();
    const failure = new PlatformError("failed", "gh api failed (exit 1): gh: Forbidden (HTTP 403)");
    const { added, lines } = await scope(repo, base, [summary(first)], { login: failure });

    expect(reviewed(added).scope).toEqual({ kind: "full", fallback: "account_unknown" });

    expect(lines.filter((line) => line.level === "warn").map((line) => [line.message, line.fields])).toEqual([
      ["the account of the review could not be read", { error: failure.message }],
      ["review scope: the whole change, not only the new commits", { scope: "full", fallback: "account_unknown" }],
    ]);
  });

  test("an error of the account read that is not the platform's is thrown", async () => {
    const { repo, base, first } = branch();

    await expect(scope(repo, base, [summary(first)], { login: new Error("broken") })).rejects.toThrow("broken");
  });

  test("a last reviewed commit that is the base of the change: the last run was not whole, not_whole", async () => {
    const { repo, base } = branch();
    const { added, change } = await scope(repo, base, [summary(base)]);

    expect(reviewed(added).scope).toEqual({ kind: "full", fallback: "not_whole", lastReviewedSha: base });
    expect(reviewed(added).patch).toBe(change.patch);
  });

  test("a review that falls back to the whole change keeps the files and the skipped files of the whole change", async () => {
    const { repo, base, second } = branch();

    write(repo, { "bun.lock": "lock v2\n", "src/c.ts": "export const c = 1;\n" });
    commit(repo, "add c and the lock file");

    const gone = "d".repeat(40);
    const fallback = (await scope(repo, base, [summary(gone)])).added;

    expect(reviewed(fallback).scope).toEqual({ kind: "full", fallback: "commit_missing", lastReviewedSha: gone });
    expect(reviewed(fallback).changedFiles).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"]);
    expect(reviewed(fallback).skippedFiles).toEqual([{ path: "bun.lock", rule: "lockfile" }]);

    const full = (await scope(repo, base, [summary(second)], { login: ME, full: true })).added;

    expect(reviewed(full).scope).toEqual({ kind: "full" });
    expect(reviewed(full).skippedFiles).toEqual([{ path: "bun.lock", rule: "lockfile" }]);

    const first = (await scope(repo, base, [])).added;

    expect(reviewed(first).skippedFiles).toEqual([{ path: "bun.lock", rule: "lockfile" }]);
  });

  test("a last reviewed commit that is not in the repository: commit_missing, and nothing is fetched", async () => {
    const { repo, base } = branch();
    const gone = "d".repeat(40);
    const { added } = await scope(repo, base, [summary(gone)]);

    expect(reviewed(added).scope).toEqual({ kind: "full", fallback: "commit_missing", lastReviewedSha: gone });
  });

  test("a branch that was rebased or force-pushed since: the last reviewed commit is no ancestor of the head, not_ancestor", async () => {
    const { repo, base, second } = branch();

    sh(repo, ["commit", "-q", "--amend", "-m", "change a, add b, reworded"]);

    const { added, head } = await scope(repo, base, [summary(second)]);

    expect(head).not.toBe(second);
    expect(reviewed(added).scope).toEqual({ kind: "full", fallback: "not_ancestor", lastReviewedSha: second });
  });

  test("the base branch merged into the branch since the last review: base_moved, because the diff from the last reviewed commit would hold the commits of the base branch", async () => {
    const { repo, second } = branch();

    sh(repo, ["checkout", "-q", "main"]);
    write(repo, { "main.ts": "export const main = 1;\n" });

    const mainTip = commit(repo, "main moves on");

    sh(repo, ["checkout", "-q", "feature"]);
    sh(repo, ["merge", "-q", "--no-edit", "main"]);

    const { added, change } = await scope(repo, mainTip, [summary(second)]);

    expect(change.baseSha).toBe(mainTip);
    expect(change.changedFiles).toEqual(["src/a.ts", "src/b.ts"]);
    expect(reviewed(added).scope).toEqual({ kind: "full", fallback: "base_moved", lastReviewedSha: second });
    expect(reviewed(added).fromSha).toBe(mainTip);
  });

  test("a base branch that moved on without being merged into the branch changes nothing: the review stays incremental", async () => {
    const { repo, first } = branch();

    sh(repo, ["checkout", "-q", "main"]);
    write(repo, { "main.ts": "export const main = 1;\n" });

    const mainTip = commit(repo, "main moves on");

    sh(repo, ["checkout", "-q", "feature"]);

    const { added } = await scope(repo, mainTip, [summary(first)]);

    expect(reviewed(added).scope).toEqual({ kind: "incremental", fromSha: first });
    expect(reviewed(added).changedFiles).toEqual(["src/a.ts", "src/b.ts"]);
  });
});
