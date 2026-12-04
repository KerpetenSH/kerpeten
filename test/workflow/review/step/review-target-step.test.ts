import { afterEach, describe, expect, test } from "bun:test";
import { Git } from "../../../../src/capability/git/Git.ts";
import { ReviewTargetWorkflow } from "../../../../src/workflow/review/ReviewTargetWorkflow.ts";
import { ReviewTargetStep } from "../../../../src/workflow/review/step/ReviewTargetStep.ts";
import type { ReviewedMergeRequest } from "../../../../src/workflow/review/types/review-workflow.ts";
import { runStep } from "../../../app/app-utils.ts";
import type { TestRunOptions } from "../../../app/types/app.ts";
import { CommitRefusingGit } from "../../../capability/git/CommitRefusingGit.ts";
import { commit, sh, write } from "../../../capability/git/git-utils.ts";
import { log } from "../../../harnesses/harnesses-utils.ts";
import { cleanDirs, repoWithBranch, reviewComponent } from "../review-utils.ts";

afterEach(cleanDirs);

/** What the target flow step adds for a review of `repo` with `base` and `mergeRequest`. */
async function targetOf(
  repo: string,
  base?: string,
  mergeRequest?: ReviewedMergeRequest,
  options: TestRunOptions = {},
) {
  const state = {
    repo,
    pathEnv: "",
    log,
    platform: undefined,
    mergeRequest,
    ...(base === undefined ? {} : { base }),
  };

  return runStep(await reviewComponent(ReviewTargetStep), state, options);
}

function pullRequest(headSha: string, baseSha: string): ReviewedMergeRequest {
  return {
    kind: "github",
    host: "github.com",
    projectId: "4242",
    number: 12,
    title: "Add div",
    description: "",
    state: "open",
    headSha,
    baseSha,
    baseRef: "main",
    tenant: "default",
  };
}

describe("review target flow step", () => {
  test("the target of a branch is the commit of --base, and the change starts at the merge base", async () => {
    const { repo, base } = repoWithBranch();

    expect(await targetOf(repo, "main")).toEqual({ target: { targetSha: base, baseSha: base } });
  });

  test("the target is the commit of the base branch as given, also when that branch went on after the change left it", async () => {
    const { repo, base } = repoWithBranch();

    sh(repo, ["checkout", "-q", "main"]);
    write(repo, { "README.md": "y\n" });

    const moved = commit(repo, "the base branch goes on");

    sh(repo, ["checkout", "-q", "feature"]);

    expect(await targetOf(repo, "main")).toEqual({ target: { targetSha: moved, baseSha: base } });
  });

  test("origin/HEAD is the default base", async () => {
    const { repo, base } = repoWithBranch();

    sh(repo, ["update-ref", "refs/remotes/origin/main", base]);
    sh(repo, ["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"]);

    expect(await targetOf(repo)).toEqual({ target: { targetSha: base, baseSha: base } });
  });

  test("without --base and without origin/HEAD the review refuses to guess, and a base that is no commit is refused", async () => {
    const { repo } = repoWithBranch();

    await expect(targetOf(repo)).rejects.toThrow("no --base given and origin/HEAD is not set; pass --base");
    await expect(targetOf(repo, "nope")).rejects.toThrow("cannot use nope as the base");
  });

  test("the target of a pull request is its base commit", async () => {
    const { repo, base, head } = repoWithBranch();

    sh(repo, ["checkout", "-q", "main"]);
    write(repo, { "README.md": "y\n" });

    const moved = commit(repo, "the base branch goes on");

    sh(repo, ["checkout", "-q", "feature"]);

    expect(await targetOf(repo, undefined, pullRequest(head, moved))).toEqual({
      target: { targetSha: moved, baseSha: base },
    });
  });

  test("a pull request whose last commit is not HEAD is refused before git is asked for its base", async () => {
    const { repo, head } = repoWithBranch();
    const other = "f".repeat(40);
    const refusing: TestRunOptions = { give: (run) => run.give(Git, new CommitRefusingGit()) };

    await expect(targetOf(repo, undefined, pullRequest(other, "e".repeat(40)), refusing)).rejects.toThrow(
      `HEAD is at ${head} but pull request 12 is at ${other}; the review is of the pull request's last commit`,
    );

    await expect(targetOf(repo, undefined, pullRequest(head, "e".repeat(40)), refusing)).rejects.toThrow(
      `git was asked for the commit ${"e".repeat(40)}`,
    );
  });

  test("a pull request whose base commit is not in the repository says to fetch it", async () => {
    const { repo, head } = repoWithBranch();
    const missing = "e".repeat(40);

    await expect(targetOf(repo, undefined, pullRequest(head, missing))).rejects.toThrow(
      `the base commit ${missing} of pull request 12 is not in this repository; fetch the branch`,
    );
  });
});

describe("review target workflow", () => {
  test("finds no merge request without a number, and the two commits of the branch", async () => {
    const { repo, base } = repoWithBranch();
    const workflow = await reviewComponent(ReviewTargetWorkflow);

    expect(await workflow.run({ repo, pathEnv: "", log, base: "main", platform: undefined })).toEqual({
      target: { mergeRequest: undefined, targetSha: base, baseSha: base },
    });
  });
});
