import { afterEach, describe, expect, test } from "bun:test";
import { PermissionGroups } from "../../../../src/capability/PermissionGroups.ts";
import { deadlines } from "../../../../src/harnesses/harnesses-utils.ts";
import { ReviewerHarness } from "../../../../src/harnesses/review/ReviewerHarness.ts";
import { ReviewerStep } from "../../../../src/workflow/review/step/ReviewerStep.ts";
import { runStep } from "../../../app/app-utils.ts";
import { commit, write } from "../../../capability/git/git-utils.ts";
import { capturingLogger, log } from "../../../harnesses/harnesses-utils.ts";
import { mockClient, promptText } from "../../../test-utils.ts";
import type { LanguageModelV4CallOptions } from "../../../types/mock.ts";
import { cleanDirs, config, good, repoWithBranch, reviewComponent, scoped } from "../review-utils.ts";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** What a model call sends, with the nonce of its data blocks replaced, so two runs of one request compare equal. */
function sent(call: LanguageModelV4CallOptions | undefined): string {
  const { prompt, tools, toolChoice, maxOutputTokens, responseFormat } = call ?? ({} as LanguageModelV4CallOptions);

  return JSON.stringify({ prompt, tools, toolChoice, maxOutputTokens, responseFormat }).replace(UUID, "NONCE");
}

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

  test("a review of one group sends the model exactly the request the reviewer harness gets for the whole diff, as before the split", async () => {
    const { repo } = repoWithBranch();
    const state = await scoped(repo);
    const script = [{ text: "done" }, { text: JSON.stringify({ findings: [good] }) }];
    const viaStep = mockClient(script);
    const direct = mockClient(script);

    const added = await runStep(await reviewComponent(ReviewerStep), { ...state, reviewerClient: viaStep.client });
    const harness = await reviewComponent(ReviewerHarness);
    const { change, reviewed } = state;

    await runStep(
      {
        execute: () =>
          harness.review(
            {
              title: change.title,
              description: change.description,
              patch: reviewed.patch,
              changedFiles: reviewed.changedFiles,
              skippedFiles: reviewed.skippedFiles,
              known: change.known,
              rules: [],
              commentLanguage: state.config.comment_language,
              promptVersion: change.promptVersion,
            },
            {
              llm: direct.client,
              limits: deadlines(change.start, state.config.limits.max_duration_minutes),
              now: () => 0,
              log,
            },
          ),
      },
      state,
    );

    expect(added.review.parts.length).toBe(1);
    expect(viaStep.calls.length).toBe(2);
    expect(viaStep.calls.map((call) => sent(call))).toEqual(direct.calls.map((call) => sent(call)));
    expect(promptText(viaStep.calls[0])).not.toContain("This review is split");
  });

  test("a change of code and tests is reviewed in two parts, the code first, at most max_reviewer_parallel at a time", async () => {
    const { repo } = repoWithBranch();

    write(repo, { "test/a.test.ts": 'test("div", () => {});\n' });
    commit(repo, "test div");

    const state = await scoped(repo);
    const tested = { ...good, file: "test/a.test.ts", start_line: 1, end_line: 1 };

    const mock = mockClient([
      { text: "done" },
      { text: JSON.stringify({ findings: [good] }) },
      { text: "done" },
      { text: JSON.stringify({ findings: [tested] }) },
    ]);

    const captured = capturingLogger();

    const added = await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      config: config("limits: { max_reviewer_parallel: 1 }\n"),
      reviewerClient: mock.client,
      log: captured.log,
    });

    expect(added.review.parts.map((part) => [part.number, part.kind, part.files])).toEqual([
      [1, "code", ["src/a.ts"]],
      [2, "tests", ["test/a.test.ts"]],
    ]);

    expect(added.review.findings).toEqual([good, tested]);
    expect(added.review.usage).toMatchObject({ calls: 4, input_tokens: 400 });
    expect(promptText(mock.calls[0])).toContain("This is part 1 of 2");
    expect(promptText(mock.calls[0])).toContain("+export const div");
    expect(promptText(mock.calls[0])).not.toContain("+test(");
    expect(promptText(mock.calls[2])).toContain("This is part 2 of 2");
    expect(promptText(mock.calls[2])).toContain("+test(");
    expect(promptText(mock.calls[2])).not.toContain("+export const div");

    expect(captured.lines.find((line) => line.message === "reviewer stage started")?.fields).toEqual({
      parts: 2,
      code: 1,
      tests: 1,
      parallel: 1,
    });
  });
});
