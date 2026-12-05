import { describe, expect, test } from "bun:test";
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
import { addedSection, textSection } from "../../layer/change/change-utils.ts";
import { noRun } from "../../test-utils.ts";
import { capturingLogger, component, log } from "../harnesses-utils.ts";
import type { FakeReviewerAnswer } from "../types/harnesses.ts";
import { FakeReviewerLlm } from "./FakeReviewerLlm.ts";

const pool = await component(ReviewerPool, [ReviewerHarness, ReviewerPool]);

const base: ReviewerStageBase = {
  title: "Add helpers",
  description: "Adds a few helpers.",
  changedFiles: ["src/a.ts", "src/b.ts", "src/c.ts", "test/a.test.ts"],
  skippedFiles: [],
  known: [],
  rules: [],
  commentLanguage: "en",
  promptVersion: "v12",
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

      expect(context.indexOf("This is part")).toBeLessThan(context.indexOf("Changed files:"));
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
    const llm = byPart({ 1: { findings: [finding("src/a.ts")], onRun: () => (stop = stopped) } });

    const stage = await review(
      [group(["src/a.ts"]), group(["src/b.ts"]), group(["src/c.ts"])],
      options(llm, { parallel: 1 }, { stop: () => stop }),
    );

    expect(llm.contexts.length).toBe(1);
    expect(stage.parts.map((part) => part.status)).toEqual(["reviewed", "not_started", "not_started"]);
    expect(stage.parts[1]?.reason).toBe("the reviewer stopped before this part: ChatGPT plan: usage limit reached");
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
