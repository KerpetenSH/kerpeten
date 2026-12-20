import { afterEach, describe, expect, test } from "bun:test";
import { PermissionGroups } from "../../../../src/capability/PermissionGroups.ts";
import { deadlines } from "../../../../src/harnesses/harnesses-utils.ts";
import { RecordingLlm } from "../../../../src/harnesses/judge/RecordingLlm.ts";
import { ReviewerHarness } from "../../../../src/harnesses/review/ReviewerHarness.ts";
import { ReviewerStep } from "../../../../src/workflow/review/step/ReviewerStep.ts";
import { runStep } from "../../../app/app-utils.ts";
import { commit, write } from "../../../capability/git/git-utils.ts";
import { capturingLogger, log } from "../../../harnesses/harnesses-utils.ts";
import { mockReviewer, promptText, savedFindings } from "../../../test-utils.ts";
import type { LanguageModelV4CallOptions } from "../../../types/mock.ts";
import { cleanDirs, config, good, repoWithBranch, reviewComponent, skilled } from "../review-utils.ts";

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

const CALL_ID = /"call-\d+"/g;

function sent(call: LanguageModelV4CallOptions | undefined): string {
  const { prompt, tools, toolChoice, maxOutputTokens, responseFormat } = call ?? ({} as LanguageModelV4CallOptions);

  return JSON.stringify({ prompt, tools, toolChoice, maxOutputTokens, responseFormat })
    .replace(UUID, "NONCE")
    .replace(CALL_ID, '"CALL"');
}

afterEach(cleanDirs);

describe("reviewer flow step", () => {
  test("adds the reviewer's run on the change, with the tools of the permission group", async () => {
    const { repo } = repoWithBranch();
    const state = await skilled(repo);
    const mock = mockReviewer(savedFindings([good]));
    const captured = capturingLogger();

    const added = await runStep(
      await reviewComponent(ReviewerStep),
      { ...state, reviewerClient: mock.client, log: captured.log },
      { grant: PermissionGroups.SET.grant("read") },
    );

    expect(Object.keys(added)).toEqual(["review", "judgeWindow"]);
    expect(added.review).toMatchObject({ completed: true, findings: [good], toolCalls: 0 });

    expect(mock.calls[0]?.tools?.map((tool) => tool.name)).toEqual([
      "list_dir",
      "read_file",
      "grep",
      "glob",
      "read_skill",
      "write_note",
      "list_notes",
      "remove_note",
    ]);

    expect(promptText(mock.calls[0])).toContain("It divides.");

    expect(captured.lines.filter((line) => line.message === "permission group").map((line) => line.fields)).toEqual([
      { group: "read", permissions: "repo:read, repo:search, skills:read, mcp-servers:read" },
    ]);
  });

  test("passes the skipped files of the reviewed part to the reviewer, not those of the whole change, and no block when there is none", async () => {
    const { repo } = repoWithBranch();
    const state = await skilled(repo);
    const script = savedFindings([]);
    const none = mockReviewer(script);
    const some = mockReviewer(script);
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
    const state = await skilled(repo);

    const mock = mockReviewer([
      {
        toolCalls: [
          { name: "read_file", input: { path: "src/a.ts" } },
          { name: "list_dir", input: { path: "." } },
        ],
      },
      ...savedFindings([]),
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
    const state = await skilled(repo);
    const script = savedFindings([good]);
    const viaStep = mockReviewer(script);
    const direct = mockReviewer(script);
    const recorded = new RecordingLlm(direct.client);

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
              llm: recorded,
              session: () => recorded.started,
              limits: deadlines(change.start, state.config.limits.max_duration_minutes),
              now: () => 0,
              log,
            },
          ),
      },
      state,
    );

    expect(added.review.parts.length).toBe(1);
    expect(viaStep.calls.length).toBe(4);
    expect(viaStep.calls.map((call) => sent(call))).toEqual(direct.calls.map((call) => sent(call)));
    expect(promptText(viaStep.calls[0])).not.toContain("This review is split");
  });

  test("a change of code and tests under the budget is reviewed in one part that holds both", async () => {
    const { repo } = repoWithBranch();

    write(repo, { "test/a.test.ts": 'test("div", () => {});\n' });
    commit(repo, "test div");

    const state = await skilled(repo);
    const tested = { ...good, file: "test/a.test.ts", start_line: 1, end_line: 1 };

    const mock = mockReviewer(savedFindings([good, tested]));

    const captured = capturingLogger();

    const added = await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      config: config("limits: { max_reviewer_parallel: 1 }\n"),
      reviewerClient: mock.client,
      log: captured.log,
    });

    expect(added.review.parts.map((part) => [part.number, part.files])).toEqual([[1, ["src/a.ts", "test/a.test.ts"]]]);

    expect(added.review.findings).toEqual([good, tested]);
    expect(promptText(mock.calls[0])).not.toContain("This review is split");
    expect(promptText(mock.calls[0])).toContain("+export const div");
    expect(promptText(mock.calls[0])).toContain("+test(");

    expect(captured.lines.find((line) => line.message === "reviewer stage started")?.fields).toEqual({
      parts: 1,
      sessions: 1,
      parallel: 1,
    });
  });

  test("the parts of the diff are sized by what the start of a session leaves of the context window, and with a limit of 1 one session reviews them all", async () => {
    const { repo } = repoWithBranch();

    const body = (name: string) =>
      `${Array.from({ length: 40 }, (_, i) => `export const ${name}${i} = ${i}; // ${"x".repeat(20)}`).join("\n")}\n`;

    write(repo, { "src/one.ts": body("one"), "src/two.ts": body("two") });
    commit(repo, "two larger files");

    const state = await skilled(repo);
    const plain = config("limits: { max_reviewer_parallel: 1 }\n");
    const mock = mockReviewer([{ text: "done" }, { text: "done" }]);
    const captured = capturingLogger();

    const added = await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      config: { ...plain, models: { ...plain.models, reviewer: { ...plain.models.reviewer, context_window: 10_000 } } },
      reviewerClient: mock.client,
      log: captured.log,
    });

    expect(captured.lines.filter((line) => line.message === "context window").map((line) => line.fields)).toEqual([
      { role: "reviewer", model: "m", tokens: 10_000, from: "config" },
      {
        role: "judge",
        model: "m",
        tokens: 200_000,
        from: "default",
        hint: "the provider gave no size; set context_window for the model when its window differs",
      },
    ]);

    const size = captured.lines.find((line) => line.message === "diff part size")?.fields;

    expect(size?.start_chars).toBeGreaterThan(10_500);
    expect([size?.part_chars, size?.cut_chars]).toEqual([3_000, 3_000]);
    expect(added.judgeWindow).toBe(200_000);

    expect(added.review.parts.map((part) => [part.status, part.files])).toEqual([
      ["reviewed", ["src/a.ts", "src/one.ts"]],
      ["reviewed", ["src/two.ts"]],
    ]);

    expect(mock.calls.length).toBe(4);
    expect(promptText(mock.calls[1])).toContain("This is part 2 of 2 of the change");
    expect(promptText(mock.calls[1])).toContain("Review part 2 of 2 now: its diff is above.");

    expect(captured.lines.find((line) => line.message === "reviewer stage started")?.fields).toEqual({
      parts: 2,
      sessions: 1,
      parallel: 1,
    });
  });

  test("the smaller window of the two models sizes the parts, and by default each part has a session of its own", async () => {
    const { repo } = repoWithBranch();

    const body = (name: string) =>
      `${Array.from({ length: 40 }, (_, i) => `export const ${name}${i} = ${i}; // ${"x".repeat(20)}`).join("\n")}\n`;

    write(repo, { "src/one.ts": body("one"), "src/two.ts": body("two") });
    commit(repo, "two larger files");

    const state = await skilled(repo);
    const plain = config();
    const mock = mockReviewer(Array.from({ length: 4 }, () => ({ text: "done" })));
    const captured = capturingLogger();

    const added = await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      config: { ...plain, models: { ...plain.models, judge: { ...plain.models.judge, context_window: 10_000 } } },
      reviewerClient: mock.client,
      log: captured.log,
    });

    expect(added.judgeWindow).toBe(10_000);
    expect(captured.lines.find((line) => line.message === "diff part size")?.fields.part_chars).toBe(3_000);
    expect(added.review.parts.map((part) => part.files)).toEqual([["src/a.ts", "src/one.ts"], ["src/two.ts"]]);

    expect(captured.lines.find((line) => line.message === "reviewer stage started")?.fields).toEqual({
      parts: 2,
      sessions: 2,
      parallel: 2,
    });

    expect(mock.calls).toHaveLength(6);

    for (const [number, file, other] of [
      [1, "one", "two"],
      [2, "two", "one"],
    ] as const) {
      const calls = mock.calls.map(promptText).filter((text) => text.includes(`This is part ${number} of 2`));

      expect(calls).toHaveLength(3);

      for (const text of calls) {
        expect(text).toContain("each reviewed in a session of its own");
        expect(text).toContain(`diff --git a/src/${file}.ts`);
        expect(text).not.toContain(`diff --git a/src/${other}.ts`);
      }
    }
  });

  test("a session that would not leave the reserve of its window free is compacted: the model is asked for the reviewer's headings, and the checkpoint lists the findings and the lines read", async () => {
    const { repo } = repoWithBranch();
    const state = await skilled(repo);
    const captured = capturingLogger();

    const mock = mockReviewer([
      [
        {
          toolCalls: [
            { name: "read_file", input: { path: "src/a.ts" } },
            { name: "write_note", input: { key: "div-zero", value: good } },
          ],
        },
        { input: 175_000, output: 500 },
      ],
      { text: "## Reviewed so far\nsrc/a.ts is done.\n\n## Open leads\nnone" },
      [{ text: "done" }, { input: 30_000, output: 5 }],
    ]);

    const added = await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      reviewerClient: mock.client,
      log: captured.log,
    });

    expect(mock.calls.length).toBe(5);
    expect(mock.calls[1]?.toolChoice).toEqual({ type: "auto" });

    const request = promptText(mock.calls[1]);

    for (const heading of ["## Reviewed so far", "## Ruled out", "## Open leads", "## Facts about the code"]) {
      expect(request).toContain(`${heading}\\n`);
    }

    expect(request).not.toContain("## Found out");

    const users = (mock.calls[2]?.prompt ?? []).flatMap((message) =>
      message.role === "user" ? message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])) : [],
    );

    expect(users.length).toBe(5);
    expect(users[1]).toContain("+export const div");
    expect(users[2]).toStartWith("Review the change now: its diff is above.");

    expect(users[3]).toContain(
      `## Findings so far\nThese findings are in your notebook, each under its key. Do not write them again.\ndiv-zero: ${good.file}:${good.start_line}-${good.end_line} ${good.title}\n\n## Files read\nYou read these lines with read_file. Their text is no longer in the session: read lines again only when you need their text.\n- src/a.ts: lines 1-2\n\nThis is the summary you wrote of the part that was taken out:\n\n## Reviewed so far\nsrc/a.ts is done.`,
    );

    expect(users[3]).toContain('[call read_file] {"path":"src/a.ts"}');
    expect(users[4]).toBe("Go on from where the checkpoint ends.");
    expect(added.review).toMatchObject({ completed: true, findings: [good], compactions: 1, partialReason: undefined });
    expect(captured.lines.find((line) => line.message === "reviewer ended")?.fields.compactions).toBe(1);
  });

  test("a model client that can ask its provider gives the context window when the config has none", async () => {
    const { repo } = repoWithBranch();
    const state = await skilled(repo);
    const mock = mockReviewer(savedFindings([]));
    const captured = capturingLogger();

    await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      reviewerClient: {
        ...mock.client,
        start: (input) => mock.client.start(input),
        contextWindow: async () => 500_000,
      },
      log: captured.log,
    });

    expect(captured.lines.find((line) => line.message === "context window")?.fields).toEqual({
      role: "reviewer",
      model: "m",
      tokens: 500_000,
      from: "provider",
    });

    expect(captured.lines.find((line) => line.message === "diff part size")?.fields.part_chars).toBeLessThan(270_000);
  });

  test("compact profile uses compact-v1 prompt, skips follow-up, and caps tool calls at 24 unless limits.max_tool_calls is set", async () => {
    const { repo } = repoWithBranch();
    const state = await skilled(repo);
    const baseConfig = config();

    const compactConfig = {
      ...baseConfig,
      models: { ...baseConfig.models, reviewer: { ...baseConfig.models.reviewer, profile: "compact" as const } },
    };

    const mock = mockReviewer([
      { toolCalls: [{ name: "write_note", input: { key: "div-zero", value: good } }] },
      { text: "done" },
    ]);

    const captured = capturingLogger();

    const added = await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      config: compactConfig,
      change: { ...state.change, promptVersion: "compact-v1" },
      reviewerClient: mock.client,
      log: captured.log,
    });

    expect(added.review).toMatchObject({ completed: true, findings: [good], steps: 2 });
    expect(mock.calls).toHaveLength(2);
    expect(promptText(mock.calls[0])).toContain("Keep repository inspection focused (typically 6–12 calls)");
    expect(captured.lines.some((line) => line.message === "review follow-up")).toBe(false);

    const manyReads = Array.from({ length: 25 }, (_, index) => ({
      toolCalls: [{ name: "list_dir", input: { path: ".", depth: index } }],
    }));

    const budgetMock = mockReviewer([...manyReads, { text: "done" }]);

    const capped = await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      config: compactConfig,
      change: { ...state.change, promptVersion: "compact-v1" },
      reviewerClient: budgetMock.client,
      log: capturingLogger().log,
    });

    expect(capped.review).toMatchObject({ partialReason: "tool_call_budget", toolCalls: 24 });

    const baseOverride = config("limits: { max_tool_calls: 2 }\n");

    const overrideConfig = {
      ...baseOverride,
      models: { ...baseOverride.models, reviewer: { ...baseOverride.models.reviewer, profile: "compact" as const } },
    };

    const overrideMock = mockReviewer([
      {
        toolCalls: [
          { name: "list_dir", input: { path: "." } },
          { name: "list_dir", input: { path: "src" } },
          { name: "glob", input: { pattern: "**/*.ts" } },
        ],
      },
      { text: "done" },
    ]);

    const overridden = await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      config: overrideConfig,
      change: { ...state.change, promptVersion: "compact-v1" },
      reviewerClient: overrideMock.client,
      log: capturingLogger().log,
    });

    expect(overridden.review).toMatchObject({ partialReason: "tool_call_budget", toolCalls: 2 });

    const baseHigher = config("limits: { max_tool_calls: 30 }\n");

    const higherConfig = {
      ...baseHigher,
      models: { ...baseHigher.models, reviewer: { ...baseHigher.models.reviewer, profile: "compact" as const } },
    };

    const higherMock = mockReviewer([...manyReads, { text: "done" }]);

    const higher = await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      config: higherConfig,
      change: { ...state.change, promptVersion: "compact-v1" },
      reviewerClient: higherMock.client,
      log: capturingLogger().log,
    });

    expect(higher.review).toMatchObject({ completed: true, partialReason: undefined, toolCalls: 25 });
  });

  test("ReadGuard blocks duplicate read_file calls in active context and allows one re-read after compaction", async () => {
    const { repo } = repoWithBranch();
    const state = await skilled(repo);
    const baseConfig = config();

    const compactConfig = {
      ...baseConfig,
      models: { ...baseConfig.models, reviewer: { ...baseConfig.models.reviewer, profile: "compact" as const } },
    };

    const mock = mockReviewer([
      [
        {
          toolCalls: [
            { name: "read_file", input: { path: "src/a.ts" } },
            { name: "read_file", input: { path: "./src/a.ts" } },
          ],
        },
        { input: 175_000, output: 100 },
      ],
      { text: "## Reviewed so far\nsrc/a.ts" },
      { toolCalls: [{ name: "read_file", input: { path: "src/a.ts" } }] },
      { text: "done" },
    ]);

    const captured = capturingLogger();

    const added = await runStep(await reviewComponent(ReviewerStep), {
      ...state,
      config: compactConfig,
      change: { ...state.change, promptVersion: "compact-v1" },
      reviewerClient: mock.client,
      log: captured.log,
    });

    expect(added.review).toMatchObject({ completed: true, compactions: 1 });

    const events = captured.lines
      .filter(
        (line) =>
          (line.message === "tool call" && line.fields.tool === "read_file") ||
          (line.message === "tool call denied" && line.fields.tool === "read_file") ||
          line.message === "session compacted",
      )
      .map((line) => ({
        message: line.message,
        ...(line.fields.ok === undefined ? {} : { ok: line.fields.ok }),
        ...(line.fields.interceptor === undefined ? {} : { interceptor: line.fields.interceptor }),
      }));

    expect(events).toEqual([
      { message: "tool call", ok: true },
      { message: "tool call denied", interceptor: "read-guard" },
      { message: "session compacted" },
      { message: "tool call", ok: true },
    ]);
  });
});
