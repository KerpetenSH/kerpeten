import { afterEach, describe, expect, test } from "bun:test";
import { PermissionGroups } from "../../../../src/capability/PermissionGroups.ts";
import { ReviewerStep } from "../../../../src/workflow/review/step/ReviewerStep.ts";
import { runStep } from "../../../app/app-utils.ts";
import { capturingLogger } from "../../../harnesses/harnesses-utils.ts";
import { mockClient, promptText } from "../../../test-utils.ts";
import { cleanDirs, config, good, repoWithBranch, reviewComponent, scoped } from "../review-utils.ts";

afterEach(cleanDirs);

describe("reviewer flow step", () => {
  test("adds the reviewer's run on the change, with the tools of the permission group", async () => {
    const { repo } = repoWithBranch();
    const state = await scoped(repo);
    const mock = mockClient([{ text: "done" }, { text: JSON.stringify({ findings: [good] }) }]);
    const captured = capturingLogger();

    const added = await runStep(
      await reviewComponent(ReviewerStep),
      { ...state, reviewerClient: mock.client, log: captured.log },
      { grant: PermissionGroups.SET.grant("read") },
    );

    expect(Object.keys(added)).toEqual(["review"]);
    expect(added.review).toMatchObject({ completed: true, findings: [good], toolCalls: 0 });
    expect(mock.calls[0]?.tools?.map((tool) => tool.name)).toEqual(["list_dir", "read_file", "grep", "glob"]);
    expect(promptText(mock.calls[0])).toContain("It divides.");

    expect(captured.lines.filter((line) => line.message === "permission group").map((line) => line.fields)).toEqual([
      { group: "read", permissions: "repo:read, repo:search" },
    ]);
  });

  test("passes the skipped files of the reviewed part to the reviewer, not those of the whole change, and no block when there is none", async () => {
    const { repo } = repoWithBranch();
    const state = await scoped(repo);
    const script = [{ text: "done" }, { text: JSON.stringify({ findings: [] }) }];
    const none = mockClient(script);
    const some = mockClient(script);
    const reviewerStep = await reviewComponent(ReviewerStep);

    await runStep(reviewerStep, {
      ...state,
      change: { ...state.change, skippedFiles: [{ path: "old.lock", rule: "lockfile" }] },
      reviewerClient: none.client,
    });

    await runStep(reviewerStep, {
      ...state,
      change: { ...state.change, skippedFiles: [{ path: "old.lock", rule: "lockfile" }] },
      reviewed: { ...state.reviewed, skippedFiles: [{ path: "bun.lock", rule: "lockfile" }] },
      reviewerClient: some.client,
    });

    expect(promptText(none.calls[0])).not.toContain("kipped");
    expect(promptText(some.calls[0])).toContain("=== END DATA changed-files");
    expect(promptText(some.calls[0])).not.toContain("old.lock");

    expect(promptText(some.calls[0])).toMatch(
      /=== BEGIN DATA skipped-files \S+ ===\\nbun\.lock \(lockfile\)\\n=== END DATA skipped-files/,
    );
  });

  test("the tool limit of the config makes the run partial", async () => {
    const { repo } = repoWithBranch();
    const state = await scoped(repo);

    const mock = mockClient([
      {
        toolCalls: [
          { name: "read_file", input: { path: "src/a.ts" } },
          { name: "list_dir", input: { path: "." } },
        ],
      },
      { text: JSON.stringify({ findings: [] }) },
    ]);

    const added = await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      config: config("limits: { max_tool_calls: 1 }\n"),
      reviewerClient: mock.client,
      log: capturingLogger().log,
    });

    expect(added.review).toMatchObject({ partialReason: "tool_call_budget", toolCalls: 1 });
  });
});
