import { afterEach, describe, expect, test } from "bun:test";
import { type HarnessLogger, RunScope } from "@kerpetensh/harness-kit";
import { ReviewerHarness } from "../../../src/harnesses/review/ReviewerHarness.ts";
import { ReviewerPool } from "../../../src/harnesses/review/ReviewerPool.ts";
import { unreadDiff } from "../../../src/harnesses/review/review-utils.ts";
import type {
  ReviewerFinding,
  ReviewerStageBase,
  ReviewerStageLimits,
  ReviewerStageOptions,
} from "../../../src/harnesses/review/types/review.ts";
import type { DiffGroup } from "../../../src/layer/change/types/group.ts";
import { openRun } from "../../app/app-utils.ts";
import { commit, tempRepo, write } from "../../capability/git/git-utils.ts";
import { addedSection, textSection } from "../../layer/change/change-utils.ts";
import { noRun } from "../../test-utils.ts";
import { cleanDirs, dirs, reviewComponent } from "../../workflow/review/review-utils.ts";
import { capturingLogger, component, log } from "../harnesses-utils.ts";
import type { FakeReviewerAnswer } from "../types/harnesses.ts";
import { FakeReviewerLlm } from "./FakeReviewerLlm.ts";

afterEach(cleanDirs);

const pool = await component(ReviewerPool, [ReviewerHarness, ReviewerPool]);

const base: ReviewerStageBase = {
  title: "Add helpers",
  description: "Adds a few helpers.",
  changedFiles: ["src/a.ts", "src/b.ts", "src/c.ts", "test/a.test.ts"],
  skippedFiles: [],
  known: [],
  rules: [],
  commentLanguage: "en",
  promptVersion: "v14",
};

function finding(file: string, title = `In ${file}`): ReviewerFinding {
  return {
    file,
    start_line: 1,
    end_line: 1,
    category: "bug",
    title,
    body: "wrong",
    fix: "Fix it.",
    evidence: [{ location: `${file}:1` }],
  };
}

function group(paths: readonly string[]): DiffGroup {
  const patch = paths.map((path) => textSection(path)).join("");

  return {
    files: paths.map((path) => ({ status: "modified", path })),
    patch,
    chars: patch.length,
    fit: "within_budget",
  };
}

function bigGroup(path: string, lines: number): DiffGroup {
  const patch = addedSection(path, lines);

  return { files: [{ status: "added", path }], patch, chars: patch.length, fit: "over_limit" };
}

function options(
  llm: FakeReviewerLlm,
  limits: Partial<ReviewerStageLimits> = {},
  extra: Partial<ReviewerStageOptions> = {},
  flowStepLog: HarnessLogger = log,
): ReviewerStageOptions {
  return {
    llm,
    limits: { parallel: 4, durationMinutes: 10, start: 0, ...limits },
    now: () => 0,
    log: flowStepLog,
    ...extra,
  };
}

function byPart(answers: Readonly<Record<number, FakeReviewerAnswer>>): FakeReviewerLlm {
  return new FakeReviewerLlm((context) => answers[FakeReviewerLlm.partOf(context)] ?? { findings: [] });
}

function review(groups: readonly DiffGroup[], stageOptions: ReviewerStageOptions) {
  return RunScope.enter(noRun(), () => pool.review({ base, groups }, stageOptions));
}

describe("reviewer flow step: what the sessions of a review share", () => {
  test("the alternate reviewer has its own usage and a separate notebook for the same parts", async () => {
    const first = byPart({ 1: { findings: [finding("src/a.ts", "First")] } });
    const next = byPart({ 1: { findings: [finding("src/a.ts", "Second")] } });
    const alternate = { provider: next.provider, model: "second-model", start: next.start.bind(next) };

    const result = await review(
      [group(["src/a.ts"])],
      options(first, {}, { secondReviewer: { llm: alternate, contextWindow: 200_000, promptVersion: "v18" } }),
    );

    expect(result.usage).toMatchObject({ model: first.model, role: "reviewer" });
    expect(result.secondUsage).toMatchObject({ model: "second-model", role: "reviewer" });
    expect(result.usage.calls).toBeGreaterThan(0);
    expect(result.secondUsage?.calls).toBeGreaterThan(0);
    expect(result.parts).toHaveLength(1);
    expect(result.findings.map((note) => note.title)).toEqual(["First", "Second"]);
    expect(next.contexts[0]).not.toContain("First");
  });

  test("a fresh comparison sees only earlier locations and titles as known findings", async () => {
    const note = { ...finding("src/a.ts", "Prior defect"), body: "Earlier finding body" };
    const first = byPart({ 1: { findings: [note] } });
    const next = byPart({ 1: { findings: [] } });

    const result = await review(
      [group(["src/a.ts"])],
      options(
        first,
        {},
        { secondReviewer: { llm: next, contextWindow: 200_000, promptVersion: "v19", includeTitles: true } },
      ),
    );

    expect(next.contexts[0]).toContain("known: src/a.ts: Prior defect");
    expect(next.contexts[0]).not.toContain(note.body);
    expect(result.inputs[0]?.known).toEqual([]);
    expect(result.findings).toEqual([note]);
  });

  test("F keeps part numbering, accounts for both reviewers and reports a failed replica without losing coverage", async () => {
    let calls = 0;

    const llm = new FakeReviewerLlm(() => {
      calls++;

      return calls === 3 ? { error: "second reviewer failed" } : { findings: [] };
    });

    const result = await review(
      [group(["src/a.ts"]), group(["src/b.ts"])],
      options(llm, { parallel: 2 }, { doubleHunks: true }),
    );

    expect(llm.contexts).toHaveLength(4);
    expect(result.inputs).toHaveLength(2);
    expect(result.parts.map((part) => part.number)).toEqual([1, 2]);
    expect(result.parts.map((part) => part.status)).toContain("partial");
    expect(result.partialReason).toBe("model_error");
    expect(result.notReviewed).toEqual([]);
    expect(result.usage).toMatchObject({ calls: 8, input_tokens: 600, output_tokens: 80 });
    expect(result.completed).toBe(true);
  });

  test("every session of a review marks its data with the same nonce, and another review with another", async () => {
    const marker = (context: string) => /marker (\S+) is data/.exec(context)?.[1];
    const one = byPart({});
    const other = byPart({});
    const groups = [group(["src/a.ts"]), group(["src/b.ts"]), group(["src/c.ts"])];

    await review(groups, options(one));
    await review(groups, options(other));

    expect(one.contexts.length).toBe(3);
    expect(new Set(one.contexts.map(marker)).size).toBe(1);
    expect(marker(one.contexts[0] ?? "")).toMatch(/^[0-9a-f-]{36}$/);
    expect(marker(other.contexts[0] ?? "")).not.toBe(marker(one.contexts[0] ?? ""));

    const head = (context: string) => context.slice(0, context.indexOf("The diff comes in the next message."));

    expect(head(one.contexts[0] ?? "").length).toBeGreaterThan(100);
    expect(new Set(one.contexts.map(head)).size).toBe(1);
  });

  test("a session gets its diff and then the line that tells it to review it, each in a message of its own", async () => {
    const llm = byPart({});

    await review([group(["src/a.ts"])], options(llm));

    expect(llm.contexts[0]).toEndWith(
      "=== END DATA diff " +
        `${/marker (\S+) is data/.exec(llm.contexts[0] ?? "")?.[1]} ===\n\n` +
        "Review the change now: its diff is above. Write every defect you suspect into the notebook. When you are done, end with a short reply without a tool call, as your instructions describe.",
    );
  });

  test("the size of the start of a session is its instructions and what the change is, without any diff", () => {
    const start = pool.startChars(base);
    const longer = pool.startChars({ ...base, description: `${base.description}${"x".repeat(1000)}` });

    expect(start).toBeGreaterThan(5_000);
    expect(longer - start).toBe(1000);
  });
});

describe("reviewer flow step: one session per group", () => {
  test("each session gets every changed file, the diff of its own group alone and the note of its part", async () => {
    const llm = byPart({});

    const stage = await review(
      [group(["src/a.ts", "src/b.ts"]), group(["src/c.ts"]), group(["test/a.test.ts"])],
      options(llm),
    );

    expect(stage.inputs.map((input) => input.part)).toEqual([
      { number: 1, count: 3 },
      { number: 2, count: 3 },
      { number: 3, count: 3 },
    ]);

    expect(stage.inputs[1]?.patch).toContain("diff --git a/src/c.ts");
    expect(stage.inputs[1]?.patch).not.toContain("diff --git a/src/a.ts");

    const contexts = [...llm.contexts].sort(
      (one, other) => FakeReviewerLlm.partOf(one) - FakeReviewerLlm.partOf(other),
    );

    expect(contexts.length).toBe(3);

    for (const [index, context] of contexts.entries()) {
      expect(context).toContain(
        `This review is split into 3 parts by files, each reviewed in a session of its own. This is part ${index + 1} of 3: the diff below holds only the files of this part.`,
      );

      expect(context).toMatch(
        /BEGIN DATA changed-files \S+ ===\nsrc\/a\.ts\nsrc\/b\.ts\nsrc\/c\.ts\ntest\/a\.test\.ts\n/,
      );

      expect(context.indexOf("Changed files:")).toBeLessThan(context.indexOf("This is part"));
    }

    expect(contexts[0]).toContain("diff --git a/src/a.ts");
    expect(contexts[0]).toContain("diff --git a/src/b.ts");
    expect(contexts[0]).not.toContain("diff --git a/src/c.ts");
    expect(contexts[1]).toContain("diff --git a/src/c.ts");
    expect(contexts[1]).not.toContain("diff --git a/src/a.ts");
    expect(contexts[2]).toContain("diff --git a/test/a.test.ts");
    expect(contexts[2]).not.toContain("diff --git a/src/");
  });

  test("a review of one group whose diff fits gets no part note", async () => {
    const llm = byPart({});

    await review([group(["src/a.ts", "src/b.ts", "src/c.ts"])], options(llm));

    expect(llm.contexts.length).toBe(1);
    expect(llm.contexts[0]).not.toContain("This review is split");
    expect(llm.contexts[0]).not.toContain("part 1");
  });

  test("never runs more sessions at once than the limit, keeps the parts in group order and sums the usage", async () => {
    const answers = Object.fromEntries(
      [1, 2, 3, 4, 5].map((part) => [part, { findings: [finding(`src/${part}.ts`)], delayMs: 10 }]),
    );

    const llm = byPart(answers);
    const groups = [1, 2, 3, 4, 5].map((part) => group([`src/${part}.ts`]));
    const stage = await review(groups, options(llm, { parallel: 2 }));

    expect(llm.maxRunning).toBe(2);
    expect(stage.parts.map((part) => part.number)).toEqual([1, 2, 3, 4, 5]);

    expect(stage.findings.map((item) => item.file)).toEqual([
      "src/1.ts",
      "src/2.ts",
      "src/3.ts",
      "src/4.ts",
      "src/5.ts",
    ]);

    expect(stage.usage).toMatchObject({ role: "reviewer", calls: 10, input_tokens: 5 * 150, output_tokens: 100 });
    expect(stage).toMatchObject({ completed: true, partialReason: undefined, error: undefined, notReviewed: [] });
  });

  test("a part names its number, its files and its status", async () => {
    const llm = byPart({ 2: { findings: [finding("test/a.test.ts")] } });
    const stage = await review([group(["src/a.ts"]), group(["test/a.test.ts"])], options(llm));

    expect(stage.parts.map((part) => [part.number, part.files, part.status])).toEqual([
      [1, ["src/a.ts"], "reviewed"],
      [2, ["test/a.test.ts"], "reviewed"],
    ]);

    expect(stage.findings).toEqual([finding("test/a.test.ts")]);
  });

  test("every log line of a session carries its part label", async () => {
    const captured = capturingLogger();
    const llm = byPart({ 2: { findings: undefined, error: "overloaded" } });

    await review([group(["src/a.ts"]), group(["src/b.ts"])], options(llm, {}, {}, captured.log));

    const labelled = captured.lines.filter((line) =>
      ["reviewing part", "model step", "final answer", "part ended", "file not reviewed"].includes(line.message),
    );

    expect(labelled.length).toBeGreaterThan(4);

    for (const line of labelled) expect(["1/2", "2/2"]).toContain(String(line.fields.part));

    expect(captured.lines.filter((line) => line.message === "file not reviewed").map((line) => line.fields)).toEqual([
      { part: "2/2", file: "src/b.ts", reason: "failed" },
    ]);
  });
});

describe("reviewer flow step: a session that fails or does not run", () => {
  test("a session without a result lists its files as not reviewed; the findings of the others are kept", async () => {
    const llm = byPart({
      1: { findings: [finding("src/a.ts")] },
      2: { findings: undefined, error: "overloaded" },
      3: { findings: [finding("src/d.ts")] },
    });

    const stage = await review(
      [group(["src/a.ts"]), group(["src/b.ts", "src/c.ts"]), group(["src/d.ts"])],
      options(llm),
    );

    expect(stage.completed).toBe(true);
    expect(stage.partialReason).toBe("model_error");
    expect(stage.error).toBeUndefined();
    expect(stage.findings.map((item) => item.file)).toEqual(["src/a.ts", "src/d.ts"]);

    expect(stage.notReviewed).toEqual([
      { path: "src/b.ts", part: 2, reason: "failed" },
      { path: "src/c.ts", part: 2, reason: "failed" },
    ]);

    expect(stage.parts[1]).toMatchObject({ status: "failed", reason: "overloaded", findings: [] });
  });

  test("a session that throws is a failed part, and its usage still counts", async () => {
    const llm = byPart({ 1: { findings: [finding("src/a.ts")] }, 2: { throws: true } });
    const stage = await review([group(["src/a.ts"]), group(["src/b.ts"])], options(llm));

    expect(stage.parts[1]).toMatchObject({ status: "failed" });
    expect(stage.notReviewed).toEqual([{ path: "src/b.ts", part: 2, reason: "failed" }]);
    expect(stage.findings.map((item) => item.file)).toEqual(["src/a.ts"]);
    expect(stage.usage.calls).toBe(2);
  });

  test("when no session gives a result the step has none, with the error of the first", async () => {
    const llm = byPart({ 1: { findings: undefined, error: "first" }, 2: { findings: undefined, error: "second" } });
    const stage = await review([group(["src/a.ts"]), group(["src/b.ts"])], options(llm));

    expect(stage).toMatchObject({ completed: false, error: "first", partialReason: "model_error", findings: [] });
    expect(stage.notReviewed.map((file) => file.path)).toEqual(["src/a.ts", "src/b.ts"]);
  });

  test("a session that runs out of time keeps its findings but its files are not reviewed, and a session that would start after the time is not started", async () => {
    let clock = 0;

    const llm = byPart({
      1: {
        findings: [finding("src/a.ts")],
        onRun: () => {
          clock = 8 * 60 * 1000;
        },
      },
    });

    const stage = await review(
      [group(["src/a.ts"]), group(["src/b.ts"])],
      options(llm, { parallel: 1, durationMinutes: 10, start: 0 }, { now: () => clock }),
    );

    expect(stage.parts.map((part) => [part.status, part.reason])).toEqual([
      ["partial", "time_budget"],
      ["not_started", "the reviewer time budget was used up before this part"],
    ]);

    expect(stage.notReviewed).toEqual([
      { path: "src/a.ts", part: 1, reason: "time_budget" },
      { path: "src/b.ts", part: 2, reason: "not_started" },
    ]);

    expect(stage.partialReason).toBe("time_budget");
    expect(stage.findings.map((item) => item.file)).toEqual(["src/a.ts"]);
  });

  test("a session started after the review began has less time: the window is counted from the start of the review, not of the step", async () => {
    const llm = byPart({});

    const stage = await review(
      [group(["src/a.ts"])],
      options(llm, { durationMinutes: 10, start: 0 }, { now: () => 10 * 60 * 1000 }),
    );

    expect(stage.parts[0]?.status).toBe("not_started");
    expect(llm.contexts).toEqual([]);
  });

  test("once the stop probe gives an error, no further session starts and the parts left are not reviewed", async () => {
    const stopped = new Error("ChatGPT plan: usage limit reached");
    let stop: Error | undefined;

    const llm = byPart({
      1: { findings: [finding("src/a.ts")], delayMs: 20 },
      2: { findings: [], onRun: () => (stop = stopped) },
    });

    const stage = await review(
      [group(["src/a.ts"]), group(["src/b.ts"]), group(["src/c.ts"]), group(["test/a.test.ts"])],
      options(llm, { parallel: 2 }, { stop: () => stop }),
    );

    expect(llm.contexts.length).toBe(2);
    expect(stage.parts.map((part) => part.status)).toEqual(["reviewed", "reviewed", "not_started", "not_started"]);
    expect(stage.parts[2]?.reason).toBe("the reviewer stopped before this part: ChatGPT plan: usage limit reached");
    expect(stage.partialReason).toBe("model_error");
  });

  test("refuses limits out of the bounds of the configuration", async () => {
    const llm = byPart({});

    expect(review([group(["src/a.ts"])], options(llm, { parallel: 0 }))).rejects.toThrow(
      /reviewer limits out of range/,
    );

    expect(review([group(["src/a.ts"])], options(llm, { parallel: 17 }))).rejects.toThrow(
      /reviewer limits out of range/,
    );

    expect(review([], options(llm))).rejects.toThrow("the reviewer flow step got no group to review");
  });
});

describe("reviewer flow step: one session for every part", () => {
  const three = [group(["src/a.ts", "src/b.ts"]), group(["src/c.ts"]), group(["test/a.test.ts"])];

  test("with a limit of 1 one session gets the change once and the diff of each part in a message of its own", async () => {
    const llm = byPart({ 1: { findings: [finding("src/a.ts")] }, 3: { findings: [finding("test/a.test.ts")] } });
    const captured = capturingLogger();

    const stage = await review(three, options(llm, { parallel: 1 }, {}, captured.log));

    expect(llm.contexts.length).toBe(1);

    const context = llm.contexts[0] ?? "";

    expect(context.match(/BEGIN DATA changed-files/g)?.length).toBe(1);

    expect(context).toContain(
      "The diff of the change comes in 3 parts by files, one message each. The next part comes when you end the part before it.",
    );

    const notes = [1, 2, 3].map((part) =>
      context.indexOf(`This is part ${part} of 3 of the change: the diff below holds only the files of this part.`),
    );

    expect(context.indexOf("Changed files:")).toBeLessThan(notes[0] ?? -1);
    expect(notes).toEqual([...notes].sort((one, other) => one - other));
    expect(notes[0]).toBeGreaterThan(-1);
    expect(context).not.toContain("each reviewed in a session of its own");

    expect(context.indexOf("diff --git a/src/a.ts")).toBeLessThan(notes[1] ?? -1);
    expect(context.indexOf("diff --git a/src/c.ts")).toBeGreaterThan(notes[1] ?? -1);
    expect(context.indexOf("diff --git a/test/a.test.ts")).toBeGreaterThan(notes[2] ?? -1);

    expect(stage.parts.map((part) => [part.number, part.status, part.findings.map((item) => item.file)])).toEqual([
      [1, "reviewed", ["src/a.ts"]],
      [2, "reviewed", []],
      [3, "reviewed", ["test/a.test.ts"]],
    ]);

    expect(stage.inputs.map((input) => input.part)).toEqual([
      { number: 1, count: 3 },
      { number: 2, count: 3 },
      { number: 3, count: 3 },
    ]);

    expect(stage.completed).toBe(true);
    expect(stage.partialReason).toBeUndefined();
    expect(stage.notReviewed).toEqual([]);
    expect(stage.compactions).toBe(0);
    expect(stage.usage.calls).toBe(6);

    expect(captured.lines.find((line) => line.message === "reviewer stage started")?.fields).toEqual({
      parts: 3,
      sessions: 1,
      parallel: 1,
    });

    expect(captured.lines.filter((line) => line.message === "part ended").map((line) => line.fields.part)).toEqual([
      "1/3",
      "2/3",
      "3/3",
    ]);
  });

  test("a finding written while a later part is open is listed under the part that holds its file", async () => {
    const llm = byPart({
      1: { findings: [finding("src/a.ts", "first")] },
      2: { findings: [finding("src/b.ts", "seen later"), finding("src/c.ts"), finding("docs/none.md")] },
    });

    const stage = await review(three, options(llm, { parallel: 1 }));

    expect(stage.parts.map((part) => part.findings.map((item) => item.title))).toEqual([
      ["first", "seen later"],
      ["In src/c.ts", "In docs/none.md"],
      [],
    ]);
  });

  test("a model step that fails ends the session: the parts after it are not started", async () => {
    const llm = byPart({ 1: { findings: [finding("src/a.ts")] }, 2: { findings: undefined, error: "overloaded" } });

    const stage = await review(three, options(llm, { parallel: 1 }));

    expect(stage.parts.map((part) => [part.status, part.reason])).toEqual([
      ["reviewed", undefined],
      ["failed", "overloaded"],
      ["not_started", "the reviewer stopped before this part: overloaded"],
    ]);

    expect(stage.notReviewed).toEqual([
      { path: "src/c.ts", part: 2, reason: "failed" },
      { path: "test/a.test.ts", part: 3, reason: "not_started" },
    ]);

    expect(stage.completed).toBe(true);
    expect(stage.partialReason).toBe("model_error");
    expect(stage.findings.map((item) => item.file)).toEqual(["src/a.ts"]);
  });

  test("a session that ends on a failed model step is followed by one new session, which starts at the open part and knows its findings", async () => {
    const asked = { second: 0 };
    const captured = capturingLogger();

    const llm = new FakeReviewerLlm((context) => {
      const part = FakeReviewerLlm.partOf(context);

      if (part === 1) return { findings: [finding("src/a.ts")] };

      if (part === 3) return { findings: [finding("test/a.test.ts")] };

      return asked.second++ === 0
        ? { findings: [finding("src/c.ts", "found before the failure")], error: "overloaded" }
        : { findings: [finding("src/c.ts", "found after it")] };
    });

    const stage = await review(three, options(llm, { parallel: 1 }, {}, captured.log));

    expect(llm.contexts.length).toBe(2);

    const [first, second] = llm.contexts as [string, string];

    expect(second).toContain(
      "The diff of the change comes in 3 parts by files, one message each. This session starts at part 2: the parts before it are reviewed already. The next part comes when you end the part before it.",
    );

    expect(second).toContain("- known: src/c.ts: found before the failure");
    expect(second).not.toContain("diff --git a/src/a.ts");
    expect(second).toContain("This is part 2 of 3 of the change");
    expect(second).toContain("Review part 3 of 3 now: its diff is above.");
    expect(/marker (\S+) is data/.exec(second)?.[1]).toBe(/marker (\S+) is data/.exec(first)?.[1] ?? "");

    expect(stage.parts.map((part) => [part.status, part.findings.map((item) => item.title)])).toEqual([
      ["reviewed", ["In src/a.ts"]],
      ["reviewed", ["found before the failure", "found after it"]],
      ["reviewed", ["In test/a.test.ts"]],
    ]);

    expect(stage).toMatchObject({ completed: true, partialReason: undefined, notReviewed: [] });
    expect(stage.inputs.map((input) => input.known)).toEqual([[], [], []]);
    expect(stage.usage.calls).toBe(8);

    expect(captured.lines.filter((line) => line.message.startsWith("reviewer session ended early")).length).toBe(1);
  });

  test("the new session is the only one, and none starts when the model provider stopped", async () => {
    const twice = byPart({ 2: { findings: undefined, error: "overloaded" } });

    await review(three, options(twice, { parallel: 1 }));

    expect(twice.contexts.length).toBe(2);

    const stopped = byPart({ 2: { findings: undefined, error: "overloaded" } });
    const state: { failure: Error | undefined } = { failure: undefined };

    const stage = await review(
      three,
      options(
        new FakeReviewerLlm((context) => {
          if (FakeReviewerLlm.partOf(context) === 2) state.failure = new Error("the key was refused");

          return stopped.answerTo(context, context);
        }),
        { parallel: 1 },
        { stop: () => state.failure },
      ),
    );

    expect(stage.parts.map((part) => part.status)).toEqual(["reviewed", "failed", "not_started"]);
  });

  test("a session that runs out of time keeps the findings of its part, and the parts after it are not started", async () => {
    const clock = { now: 0 };
    const llm = byPart({ 1: { findings: [finding("src/a.ts")], onRun: () => (clock.now = 11 * 60 * 1000) } });

    const stage = await review(three, options(llm, { parallel: 1 }, { now: () => clock.now }));

    expect(stage.parts.map((part) => [part.status, part.reason])).toEqual([
      ["partial", "time_budget"],
      ["not_started", "the reviewer time budget was used up before this part"],
      ["not_started", "the reviewer time budget was used up before this part"],
    ]);

    expect(stage.partialReason).toBe("time_budget");
    expect(stage.findings.map((item) => item.file)).toEqual(["src/a.ts"]);
  });

  test("a session that throws fails every part, and its usage still counts", async () => {
    const llm = byPart({ 1: { findings: [finding("src/a.ts")] }, 2: { throws: true } });

    const stage = await review(three, options(llm, { parallel: 1 }));

    expect(stage.completed).toBe(false);
    expect(stage.error).toBe("the reviewer session broke");

    expect(stage.parts.map((part) => [part.status, part.reason])).toEqual([
      ["failed", "the reviewer session broke"],
      ["failed", "the reviewer session broke"],
      ["failed", "the reviewer session broke"],
    ]);

    expect(stage.notReviewed.map((file) => file.reason)).toEqual(["failed", "failed", "failed", "failed"]);
    expect(stage.usage.calls).toBe(2);
  });

  test("a stop error before the session starts leaves every part not started, without a model call", async () => {
    const llm = byPart({});

    const stage = await review(
      three,
      options(llm, { parallel: 1 }, { stop: () => new Error("ChatGPT plan: usage limit reached") }),
    );

    expect(llm.contexts).toEqual([]);
    expect(stage.parts.map((part) => part.status)).toEqual(["not_started", "not_started", "not_started"]);
    expect(stage.parts[0]?.reason).toBe("the reviewer stopped before this part: ChatGPT plan: usage limit reached");
    expect(stage.partialReason).toBe("model_error");
    expect(stage.completed).toBe(false);
  });

  test("a review whose time is up before the session starts leaves every part not started, without a model call", async () => {
    const llm = byPart({});

    const stage = await review(three, options(llm, { parallel: 1 }, { now: () => 10 * 60 * 1000 }));

    expect(llm.contexts).toEqual([]);

    expect(stage.parts.map((part) => [part.status, part.reason])).toEqual(
      three.map(() => ["not_started", "the reviewer time budget was used up before this part"]),
    );

    expect(stage.partialReason).toBe("time_budget");
  });

  test("the log lines of the session carry the label of the part that is open", async () => {
    const reads = [{ path: "src/a.ts" }];
    const llm = byPart({ 1: { findings: [], reads }, 2: { findings: [], reads }, 3: { findings: [], reads } });
    const captured = capturingLogger();

    await review(three, options(llm, { parallel: 1 }, {}, captured.log));

    expect(captured.lines.filter((line) => line.message === "tool call").map((line) => line.fields.part)).toEqual([
      "1/3",
      "2/3",
      "3/3",
    ]);

    expect(captured.lines.find((line) => line.message === "notebook read")?.fields.part).toBeUndefined();
  });

  test("goneOn resuming on the final part keeps oneSession framing, logs the part, and sends all prior parts' findings in known", async () => {
    const asked = { third: 0 };
    const captured = capturingLogger();

    const llm = new FakeReviewerLlm((context) => {
      const part = FakeReviewerLlm.partOf(context);

      if (part === 1) return { findings: [finding("src/a.ts", "first part bug")] };
      if (part === 2) return { findings: [finding("src/c.ts", "second part bug")] };

      return asked.third++ === 0
        ? { findings: [finding("test/a.test.ts", "before third failure")], error: "overloaded" }
        : { findings: [finding("test/a.test.ts", "after third failure")], reads: [{ path: "test/a.test.ts" }] };
    });

    const stage = await review(three, options(llm, { parallel: 1 }, {}, captured.log));
    const second = llm.contexts[1] ?? "";

    expect(llm.contexts).toHaveLength(2);
    expect(second).toContain("This session starts at part 3:");
    expect(second).toContain("Review part 3 of 3 now");
    expect(second).toContain("- known: src/a.ts: first part bug");
    expect(second).toContain("- known: src/c.ts: second part bug");
    expect(second).toContain("- known: test/a.test.ts: before third failure");
    expect(stage.parts.map((part) => part.status)).toEqual(["reviewed", "reviewed", "reviewed"]);

    expect(captured.lines.filter((line) => line.message === "tool call").map((line) => line.fields.part)).toEqual([
      "3/3",
    ]);
  });

  test("inOneSession does not start a continuation session for a single-part review or deterministic errors", async () => {
    const single = byPart({ 1: { findings: undefined, error: "overloaded" } });

    await review([group(["src/a.ts"])], options(single, { parallel: 1 }));

    expect(single.contexts).toHaveLength(1);

    for (const error of ["HTTP 401 unauthorized", "insufficient_quota"]) {
      const deterministic = byPart({ 2: { findings: undefined, error } });

      await review(three, options(deterministic, { parallel: 1 }));

      expect(deterministic.contexts).toHaveLength(1);
    }
  });

  test("goneOn gives session 2 fresh ReadPages for compaction checkpoint while keeping cumulative unread coverage", async () => {
    const repo = tempRepo("kerpeten-pool-");

    dirs.push(repo);
    write(repo, { "src/a.ts": "export const a = 1;\nexport const b = 2;\n", "src/c.ts": "export const c = 3;\n" });
    commit(repo, "init");

    const run = await openRun({ repo });
    const realPool = await reviewComponent(ReviewerPool);
    const stepTwo = { count: 0 };

    const llm = new FakeReviewerLlm((context) => {
      const part = FakeReviewerLlm.partOf(context);

      if (part === 1) return { findings: [], reads: [{ path: "src/a.ts", start_line: 1, end_line: 2 }] };

      if (part === 2 && stepTwo.count++ === 0) return { findings: undefined, error: "overloaded" };

      if (part === 2 && stepTwo.count === 2) {
        return { findings: [], reads: [{ path: "src/c.ts", start_line: 1, end_line: 1 }], inputTokens: 850 };
      }

      return { findings: [] };
    });

    const stage = await RunScope.enter(run, () =>
      realPool.review(
        { base, groups: [group(["src/a.ts"]), group(["src/c.ts"]), group(["test/a.test.ts"])] },
        options(llm, { parallel: 1 }, { contextWindow: 1000 }),
      ),
    );

    expect(stage.compactions).toBe(1);
    expect(llm.restarts).toHaveLength(1);
    expect(llm.restarts[0]?.[2]).toContain("- src/c.ts: lines 1-1");
    expect(llm.restarts[0]?.[2]).not.toContain("src/a.ts");
  });

  test("inOneSession attributes run.error only to model_error parts and not to earlier tool_call_budget parts", async () => {
    const reads = Array.from({ length: 4 }, () => ({ path: "src/a.ts" }));
    const llm = byPart({ 1: { findings: [], reads }, 2: { findings: undefined, error: "HTTP 401 unauthorized" } });
    const stage = await review(three, options(llm, { parallel: 1, maxToolCalls: 2 }));

    expect(stage.parts.map((part) => [part.status, part.reason])).toEqual([
      ["partial", "tool_call_budget"],
      ["failed", "HTTP 401 unauthorized"],
      ["not_started", "the reviewer stopped before this part: HTTP 401 unauthorized"],
    ]);
  });

  test("a review of one part in one session labels every line of the session with the part", async () => {
    const llm = byPart({ 1: { findings: [], reads: [{ path: "src/a.ts" }] } });
    const captured = capturingLogger();

    await review([group(["src/a.ts"])], options(llm, { parallel: 1 }, {}, captured.log));

    const session = captured.lines.filter((line) =>
      ["tool call", "model step", "notebook read"].includes(line.message),
    );

    expect(session.length).toBeGreaterThan(2);

    for (const line of session) expect(line.fields.part).toBe("1/1");
  });

  test("a session that fills its context window is compacted and goes on with the part it is on", async () => {
    const asked = { first: 0 };

    const llm = new FakeReviewerLlm((context) => {
      if (FakeReviewerLlm.partOf(context) === 2) return { findings: [finding("src/c.ts")] };

      if (FakeReviewerLlm.partOf(context) === 3) return { findings: [] };

      return asked.first++ === 0
        ? { findings: [finding("src/a.ts")], inputTokens: 850 }
        : { findings: [finding("src/b.ts")] };
    });

    const stage = await review(three, options(llm, { parallel: 1 }, { contextWindow: 1000 }));

    expect(stage.compactions).toBe(1);
    expect(llm.restarts.length).toBe(1);

    const [part, task, checkpoint, goOn, ...rest] = llm.restarts[0] ?? [];

    expect(part).toContain("This is part 1 of 3 of the change");
    expect(part).toContain("diff --git a/src/a.ts");
    expect(task).toStartWith("Review part 1 of 3 now: its diff is above.");

    expect(checkpoint).toContain(
      "## Findings so far\nThese findings are in your notebook, each under its key. Do not write them again.\nfinding-1: src/a.ts:1-1 In src/a.ts\n\n## Files read\n",
    );

    expect(checkpoint).toContain("\n\n## Ruled out\nwhat the session did so far");
    expect([goOn, rest]).toEqual(["Go on from where the checkpoint ends.", []]);
    expect(stage.parts.map((item) => item.status)).toEqual(["reviewed", "reviewed", "reviewed"]);
    expect(stage.findings.map((item) => item.file)).toEqual(["src/a.ts", "src/b.ts", "src/c.ts"]);
    expect(stage.usage.calls).toBe(8);
  });

  test("the tool call limit holds for each part", async () => {
    const reads = Array.from({ length: 5 }, () => ({ path: "src/a.ts" }));
    const llm = byPart({ 1: { findings: [], reads }, 2: { findings: [finding("src/c.ts")], reads } });

    const stage = await review(three, options(llm, { parallel: 1, maxToolCalls: 2 }));

    expect(stage.parts.map((part) => [part.status, part.reason, part.toolCalls])).toEqual([
      ["partial", "tool_call_budget", 2],
      ["partial", "tool_call_budget", 2],
      ["reviewed", undefined, 0],
    ]);
  });
});

describe("reviewer flow step: a file whose diff is longer than the input limit", () => {
  test("gets a session of its own whose note names the lines past the cut; left unread, the file is not reviewed", async () => {
    const big = bigGroup("src/big.ts", 70_000);
    const llm = byPart({});
    const stage = await review([big], options(llm));
    const unread = unreadDiff(big.patch, 400_000);

    expect(unread.lines?.to).toBe(70_000);
    expect(llm.contexts[0]).not.toContain("This review is split");

    expect(llm.contexts[0]).toContain(
      `The diff of the file of this part is longer than the input limit, so the diff below is cut at 400000 characters. The rest of its changes are on lines ${unread.lines?.from} to 70000 of the file at the head commit. Read those lines with read_file page by page before you finish, from start_line ${unread.lines?.from} on;`,
    );

    expect(llm.contexts[0]).toContain("cut at 400000 characters; the note above says how to read the rest):");

    expect(stage.parts[0]).toMatchObject({
      status: "partial",
      reason: "diff_unread",
      fit: "over_limit",
      diffCutAt: 400_000,
    });

    expect(stage.notReviewed).toEqual([{ path: "src/big.ts", part: 1, reason: "diff_unread" }]);
    expect(stage.partialReason).toBeUndefined();
  });

  test("a cut part that only removes lines has nothing to read, so the file is not reviewed", async () => {
    const lines = Array.from({ length: 70_000 }, () => "-line");

    const patch = [
      "diff --git a/src/old.ts b/src/old.ts",
      "deleted file mode 100644",
      "--- a/src/old.ts",
      "+++ /dev/null",
      "@@ -1,70000 +0,0 @@",
      ...lines,
      "",
    ].join("\n");

    const llm = byPart({});

    const stage = await review(
      [{ files: [{ status: "deleted", path: "src/old.ts" }], patch, chars: patch.length, fit: "over_limit" }],
      options(llm),
    );

    expect(llm.contexts[0]).toContain(
      "The cut part has no line in the file at the head commit, so nothing of it can be read",
    );

    expect(stage.notReviewed).toEqual([{ path: "src/old.ts", part: 1, reason: "diff_unread" }]);
  });
});
