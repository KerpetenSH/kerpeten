import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { RunScope, StepContext, WorkflowEnd } from "@kerpetensh/harness-kit";
import { RepoJail } from "../../../../src/capability/repo/RepoJail.ts";
import { ChangeStep } from "../../../../src/workflow/review/step/ChangeStep.ts";
import { openRun, runStep } from "../../../app/app-utils.ts";
import { commit, sh, tempRepo, write } from "../../../capability/git/git-utils.ts";
import { branchReview, cleanDirs, config, dirs, repoWithBranch, reviewComponent, runValues } from "../review-utils.ts";

afterEach(() => {
  cleanDirs();
  mock.restore();
});

function step(): Promise<ChangeStep> {
  return reviewComponent(ChangeStep, () => 42);
}

describe("change flow step", () => {
  test("adds the change against the merge base", async () => {
    const { repo, base, head } = repoWithBranch();

    const added = await runStep(await step(), {
      repo,
      ...branchReview(repo),
      pathEnv: "",
      ...runValues(),
    });

    if (added instanceof WorkflowEnd) throw new Error("the change is not empty");

    expect(added.change).toEqual({
      targetSha: base,
      baseSha: base,
      headSha: head,
      changedFiles: ["src/a.ts"],
      skippedFiles: [],
      promptVersion: "v20",
      start: 42,
      patch: expect.stringContaining("x / y"),
      files: [{ status: "modified", path: "src/a.ts" }],
      title: "feature",
      description: expect.stringContaining("It divides."),
      known: [],
      judgePromptVersion: "v19",
    });

    expect(Object.keys(added)).toEqual(["change", "mergeRequest"]);
    expect(added.mergeRequest).toBeUndefined();
  });

  test("selects compact-v1 promptVersion when models.reviewer.profile is compact", async () => {
    const { repo } = repoWithBranch();
    const baseConfig = config();

    const compactConfig = {
      ...baseConfig,
      models: { ...baseConfig.models, reviewer: { ...baseConfig.models.reviewer, profile: "compact" as const } },
    };

    const added = await runStep(await step(), {
      repo,
      ...branchReview(repo),
      pathEnv: "",
      ...runValues(),
      config: compactConfig,
    });

    if (added instanceof WorkflowEnd) throw new Error("the change is not empty");

    expect(added.change.promptVersion).toBe("compact-v1");
  });

  test("the change is between the two commits of the target, also when the base branch went on after the change left it", async () => {
    const { repo, base, head } = repoWithBranch();

    sh(repo, ["checkout", "-q", "main"]);
    write(repo, { "README.md": "y\n" });

    const target = commit(repo, "the base branch goes on");

    sh(repo, ["checkout", "-q", "feature"]);

    const added = await runStep(await step(), {
      repo,
      ...branchReview(repo),
      pathEnv: "",
      ...runValues(),
    });

    if (added instanceof WorkflowEnd) throw new Error("the change is not empty");

    expect(target).not.toBe(base);
    expect(added.change).toMatchObject({ targetSha: target, baseSha: base, headSha: head });
  });

  test("leaves the repository jail to the first tool that takes it, which builds it over the files tracked at HEAD", async () => {
    const { repo } = repoWithBranch();
    const input = { repo, ...branchReview(repo), pathEnv: "", ...runValues() };
    const run = await openRun(input);
    const built = spyOn(RepoJail.prototype, "build");
    const changeStep = await step();

    await run.prepare(changeStep);
    await RunScope.enter(run, () => changeStep.execute(input, new StepContext("ChangeStep", run)));

    expect(built).not.toHaveBeenCalled();
    expect((await run.ready(RepoJail)).files).toEqual(["README.md", "src/a.ts"]);
    expect(built).toHaveBeenCalledTimes(1);
  });

  test("an empty diff ends the review with an empty result", async () => {
    const repo = tempRepo("kerpeten-flow step-");

    dirs.push(repo);
    write(repo, { "a.ts": "1\n" });

    const head = commit(repo, "base");

    const added = await runStep(await step(), {
      repo,
      ...branchReview(repo),
      pathEnv: "",
      ...runValues(),
    });

    expect(added).toEqual(
      new WorkflowEnd({
        baseSha: head,
        headSha: head,
        changedFiles: [],
        skippedFiles: [],
        dropped: {},
        clipped: 0,
        promptVersion: "v20",
        scope: { kind: "full" },
        findings: [],
        partial: false,
        parts: [],
        notReviewed: [],
        usage: [],
        toolCalls: 0,
        judgeToolCalls: 0,
      }),
    );
  });

  test("a mechanical file is left out of the changed files and the patch, and named as skipped with its rule", async () => {
    const { repo } = repoWithBranch();

    write(repo, { "bun.lock": "lock v2\n", "docs/api.md": "api\n", "logo.png": new Uint8Array([1, 0, 2]) });
    commit(repo, "lock");

    const state = { repo, ...branchReview(repo), pathEnv: "", ...runValues() };
    const added = await runStep(await step(), state);

    if (added instanceof WorkflowEnd) throw new Error("the change is not empty");

    expect(added.change.changedFiles).toEqual(["docs/api.md", "src/a.ts"]);

    expect(added.change.skippedFiles).toEqual([
      { path: "bun.lock", rule: "lockfile" },
      { path: "logo.png", rule: "binary" },
    ]);

    expect(added.change.patch).toContain("x / y");
    expect(added.change.patch).toContain("+++ b/docs/api.md");
    expect(added.change.patch).not.toContain("bun.lock");
    expect(added.change.patch).not.toContain("logo.png");

    const listed = await runStep(await step(), {
      ...state,
      config: config('ignore: ["docs/**"]\ninclude: ["bun.lock"]\n'),
    });

    if (listed instanceof WorkflowEnd) throw new Error("the change is not empty");

    expect(listed.change.changedFiles).toEqual(["bun.lock", "src/a.ts"]);

    expect(listed.change.skippedFiles).toEqual([
      { path: "docs/api.md", rule: "ignore", pattern: "docs/**" },
      { path: "logo.png", rule: "binary" },
    ]);

    expect(listed.change.patch).toContain("+lock v2");
    expect(listed.change.patch).not.toContain("docs/api.md");
  });

  test("a change of mechanical files alone ends the review with the empty result, which names them", async () => {
    const repo = tempRepo("kerpeten-flow step-");

    dirs.push(repo);
    write(repo, { "a.ts": "1\n", "bun.lock": "lock v1\n" });

    const base = commit(repo, "base");

    sh(repo, ["checkout", "-q", "-b", "feature"]);
    write(repo, { "bun.lock": "lock v2\n", "src/generated/client.ts": "export const client = 1;\n" });

    const head = commit(repo, "lock");

    const added = await runStep(await step(), {
      repo,
      ...branchReview(repo),
      pathEnv: "",
      ...runValues(),
    });

    expect(added).toEqual(
      new WorkflowEnd({
        baseSha: base,
        headSha: head,
        changedFiles: [],
        skippedFiles: [
          { path: "bun.lock", rule: "lockfile" },
          { path: "src/generated/client.ts", rule: "generated" },
        ],
        dropped: {},
        clipped: 0,
        promptVersion: "v20",
        scope: { kind: "full" },
        findings: [],
        partial: false,
        parts: [],
        notReviewed: [],
        usage: [],
        toolCalls: 0,
        judgeToolCalls: 0,
      }),
    );
  });
});
