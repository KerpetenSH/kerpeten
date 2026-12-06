import { describe, expect, test } from "bun:test";
import { type HarnessLogger, type LlmSession, RunScope } from "@kerpetensh/harness-kit";
import { JudgeHarness } from "../../../src/harnesses/judge/JudgeHarness.ts";
import { JudgePool } from "../../../src/harnesses/judge/JudgePool.ts";
import { RecordingSession } from "../../../src/harnesses/judge/RecordingSession.ts";
import type { JudgeOutput, JudgeStepLimits, JudgeStepOptions } from "../../../src/harnesses/judge/types/judge.ts";
import type { ChangeInput, ReviewerFinding } from "../../../src/harnesses/review/types/review.ts";
import { noRun } from "../../test-utils.ts";
import { capturingLogger, component, log } from "../harnesses-utils.ts";
import type { FakeJudgeAnswer } from "../types/harnesses.ts";
import { FakeJudgeLlm } from "./FakeJudgeLlm.ts";

const base: ReviewerFinding = {
  file: "src/a.ts",
  start_line: 2,
  end_line: 2,
  category: "bug",
  title: "A",
  body: "y can be 0",
  fix: "Throw when y is 0.",
  evidence: [{ location: "src/a.ts:2" }],
};

const change: ChangeInput = {
  title: "",
  description: "",
  patch: "",
  changedFiles: [],
  skippedFiles: [],
  known: [],
  rules: [],
};

function labels(name: string): JudgeOutput {
  return {
    impact: "degraded",
    trigger: "normal",
    fix_effort: "easy",
    verdict: "verified",
    origin: "introduced",
    rationale: name,
    evidence: [{ location: "src/a.ts:2" }],
  };
}

function findings(...names: string[]): ReviewerFinding[] {
  return names.map((title) => ({ ...base, title }));
}

function fake(answers: Record<string, Partial<FakeJudgeAnswer>> = {}): FakeJudgeLlm {
  return new FakeJudgeLlm((context) => {
    const name = FakeJudgeLlm.titleOf(context);

    return { name, labels: labels(name), ...answers[name] };
  });
}

const pool = await component(JudgePool, [JudgeHarness, JudgePool]);

function step(
  llm: FakeJudgeLlm,
  limits: Partial<JudgeStepLimits> = {},
  now: () => number = () => 0,
  flowStepLog: HarnessLogger = log,
): JudgeStepOptions {
  return {
    llm,
    limits: { parallel: 4, maxToolCalls: 15, durationMinutes: 10, ...limits },
    now,
    log: flowStepLog,
  };
}

function judge(options: JudgeStepOptions, names: ReviewerFinding[]) {
  return RunScope.enter(noRun(), () =>
    pool.judge(
      { findings: names, changes: names.map(() => change), commentLanguage: "en", promptVersion: "v15" },
      options,
    ),
  );
}

function rationales(outcomes: readonly ({ labels: JudgeOutput } | { judgeError: unknown })[]): string[] {
  return outcomes.map((outcome) => ("labels" in outcome ? outcome.labels.rationale : "error"));
}

describe("judge flow step", () => {
  test("never runs more calls at once than the limit", async () => {
    const llm = fake(Object.fromEntries(["A", "B", "C", "D", "E", "F"].map((name) => [name, { delayMs: 15 }])));
    const result = await judge(step(llm, { parallel: 2 }), findings("A", "B", "C", "D", "E", "F"));

    expect(llm.maxRunning).toBe(2);
    expect(rationales(result.outcomes)).toEqual(["A", "B", "C", "D", "E", "F"]);
  });

  test("with a limit of 1 the calls run one after the other", async () => {
    const llm = fake({ A: { delayMs: 20 }, B: { delayMs: 5 } });

    await judge(step(llm, { parallel: 1 }), findings("A", "B", "C"));

    expect(llm.maxRunning).toBe(1);
    expect(llm.events).toEqual(["start A", "end A", "start B", "end B", "start C", "end C"]);
  });

  test("keeps the reviewer's order whatever order the calls end in", async () => {
    const llm = fake({ B: { delayMs: 40 }, C: { delayMs: 20 } });
    const result = await judge(step(llm, { parallel: 3 }), findings("A", "B", "C", "D"));

    expect(llm.events.filter((event) => event.startsWith("end"))).toEqual(["end A", "end D", "end C", "end B"]);
    expect(rationales(result.outcomes)).toEqual(["A", "B", "C", "D"]);
  });

  test("a call that fails or throws gives only its own finding a judge error", async () => {
    const llm = fake({
      B: { throws: true },
      C: { labels: undefined, error: "overloaded" },
    });

    const result = await judge(step(llm), findings("A", "B", "C", "D"));

    expect(result.outcomes[0]).toEqual({ labels: labels("A") });
    expect(result.outcomes[1]).toEqual({ judgeError: { reason: "harness_error", message: "session of B broke" } });
    expect(result.outcomes[2]).toEqual({ judgeError: { reason: "model_error", message: "overloaded" } });
    expect(result.outcomes[3]).toEqual({ labels: labels("D") });
    expect(result.partialReason).toBeUndefined();
  });

  test("a finding whose judge had a failed model step gets a judge error with the step's error and no labels", async () => {
    const llm = fake({ B: { stepError: "service_unavailable_error" } });

    const result = await judge(step(llm), findings("A", "B", "C"));

    expect(result.outcomes[0]).toEqual({ labels: labels("A") });

    expect(result.outcomes[1]).toEqual({
      judgeError: { reason: "model_error", message: "service_unavailable_error" },
    });

    expect(result.outcomes[2]).toEqual({ labels: labels("C") });
    expect(result.partialReason).toBeUndefined();
  });

  test("every line of a judge call carries the number of its finding, with a line at its start and its end", async () => {
    const llm = fake({ A: { delayMs: 20 }, C: { labels: undefined, error: "overloaded" } });
    const captured = capturingLogger();

    await judge(
      step(llm, { parallel: 3 }, () => 0, captured.log),
      findings("A", "B", "C"),
    );

    const calls = captured.lines.filter((line) => !line.message.startsWith("judge stage"));

    expect(calls.length).toBeGreaterThan(0);

    for (const line of calls) expect([1, 2, 3]).toContain(line.fields.finding as number);

    expect(calls.filter((line) => line.message === "judging finding").map((line) => line.fields)).toEqual([
      { finding: 1, of: 3, file: "src/a.ts" },
      { finding: 2, of: 3, file: "src/a.ts" },
      { finding: 3, of: 3, file: "src/a.ts" },
    ]);

    const ends = calls
      .filter((line) => line.level === "info" && line.message.startsWith("finding "))
      .sort((a, b) => Number(a.fields.finding) - Number(b.fields.finding));

    const judged = {
      file: "src/a.ts",
      verdict: "verified",
      impact: "degraded",
      trigger: "normal",
      origin: "introduced",
      ms: 0,
    };

    expect(ends.map((line) => [line.message, line.fields])).toEqual([
      ["finding judged", { finding: 1, ...judged }],
      ["finding judged", { finding: 2, ...judged }],
      ["finding not judged", { finding: 3, file: "src/a.ts", reason: "model_error", ms: 0 }],
    ]);
  });

  test("all calls share one deadline from the start of the flow step", async () => {
    const clock = { now: 1_000 };
    const llm = fake({ A: { onRun: () => (clock.now += 50_000) } });

    const result = await judge(
      step(llm, { parallel: 1, durationMinutes: 1 }, () => clock.now),
      findings("A", "B", "C"),
    );

    expect(result.outcomes[0]).toEqual({ labels: labels("A") });

    for (const outcome of result.outcomes.slice(1)) {
      expect(outcome).toMatchObject({ judgeError: { reason: "time_budget" } });
    }

    expect(result.partialReason).toBe("time_budget");
    expect(llm.events).toEqual(["start A", "end A"]);
  });

  test("a call stopped by the deadline before it wrote a verdict makes the flow step partial", async () => {
    const clock = { now: 1_000 };
    const llm = fake({ A: { labels: undefined, onRun: () => (clock.now += 50_000) } });

    const result = await judge(
      step(llm, { parallel: 1, durationMinutes: 1 }, () => clock.now),
      findings("A"),
    );

    expect(result.outcomes[0]).toEqual({
      judgeError: { reason: "time_budget", message: "the judge ended without a verdict in its notebook" },
    });

    expect(result.partialReason).toBe("time_budget");
  });

  test("the flow step counts its time from its own start, not from the start of the run", async () => {
    const late = 3 * 60 * 60 * 1000;

    const result = await judge(
      step(fake(), { durationMinutes: 1 }, () => late),
      findings("A", "B", "C"),
    );

    expect(rationales(result.outcomes)).toEqual(["A", "B", "C"]);
    expect(result.partialReason).toBeUndefined();
  });

  test("a call that throws after model calls still counts its tokens in the usage", async () => {
    const llm = fake({ A: { throwsAfterUsage: true, inputTokens: 300 } });
    const result = await judge(step(llm, { parallel: 1 }), findings("A"));

    expect(result.outcomes[0]).toEqual({
      judgeError: { reason: "harness_error", message: "session of A broke after a model call" },
    });

    expect(result.usage).toEqual({
      role: "judge",
      provider: "openai",
      model: "judge-model",
      input_tokens: 300,
      output_tokens: 10,
      calls: 1,
    });
  });

  test("a call that reports a bad input count keeps its labels and the count counts as unknown", async () => {
    const llm = fake({ A: { inputTokens: -5 }, B: { inputTokens: Number.NaN } });
    const result = await judge(step(llm, { parallel: 1 }), findings("A", "B", "C"));

    expect(rationales(result.outcomes)).toEqual(["A", "B", "C"]);
    expect(result.partialReason).toBeUndefined();
    expect(result.unknownUsageCalls).toBe(2);
    expect(result.usage.input_tokens).toBe(100);
    expect(result.usage.calls).toBe(3);
  });

  test("a call that throws after tool calls still counts them, within the tool limit", async () => {
    const llm = fake({ A: { toolCalls: 3, throwsAfterUsage: true }, B: { toolCalls: 1 } });
    const result = await judge(step(llm, { parallel: 2, maxToolCalls: 2 }), findings("A", "B"));

    expect(result.outcomes[0]).toMatchObject({ judgeError: { reason: "harness_error" } });
    expect(result.outcomes[1]).toEqual({ labels: labels("B") });
    expect(result.toolCalls).toBe(3);
  });

  test("the tool limit applies to each judge call", async () => {
    const llm = fake({ A: { toolCalls: 5 }, B: { toolCalls: 5 } });
    const result = await judge(step(llm, { maxToolCalls: 2 }), findings("A", "B"));
    const skipped = llm.toolOutputs.filter((output) => String(output).startsWith("not run: the tool call budget"));

    expect(result.toolCalls).toBe(4);
    expect(skipped.length).toBe(6);
    expect(rationales(result.outcomes)).toEqual(["A", "B"]);
  });

  test("without a tool limit every tool call of a judge call runs", async () => {
    const llm = fake({ A: { toolCalls: 40 } });

    const unlimited: JudgeStepOptions = {
      llm,
      limits: { parallel: 4, durationMinutes: 10 },
      now: () => 0,
      log,
    };

    const result = await judge(unlimited, findings("A"));
    const skipped = llm.toolOutputs.filter((output) => String(output).startsWith("not run: the tool call budget"));

    expect(result.toolCalls).toBe(40);
    expect(skipped.length).toBe(0);
    expect(rationales(result.outcomes)).toEqual(["A"]);
  });

  test("sums the usage of every call under the judge model", async () => {
    const llm = fake();
    const result = await judge(step(llm), findings("A", "B", "C"));

    expect(result.usage).toEqual({
      role: "judge",
      provider: "openai",
      model: "judge-model",
      input_tokens: 300,
      output_tokens: 30,
      calls: 3,
    });
  });

  test("once the stop probe gives an error no further judge call starts and every finding left gets a model error", async () => {
    const refusal = new Error("plan usage stopped the request");
    const provider: { failure: Error | undefined } = { failure: undefined };
    const llm = fake({ A: { delayMs: 20 }, B: { onRun: () => (provider.failure = refusal) } });
    const captured = capturingLogger();

    const result = await judge(
      { ...step(llm, { parallel: 2 }, () => 0, captured.log), stop: () => provider.failure },
      findings("A", "B", "C", "D"),
    );

    expect(llm.events).toEqual(["start A", "start B", "end B", "end A"]);
    expect(rationales(result.outcomes)).toEqual(["A", "B", "error", "error"]);

    for (const outcome of result.outcomes.slice(2)) {
      expect(outcome).toEqual({
        judgeError: {
          reason: "model_error",
          message: "the judge stopped before this finding: plan usage stopped the request",
        },
      });
    }

    expect(result.partialReason).toBeUndefined();

    expect(
      captured.lines.filter((line) => line.level === "warn").map((line) => [line.message, line.fields.finding]),
    ).toEqual([
      ["finding not judged", 3],
      ["finding not judged", 4],
    ]);
  });

  test("a run component that cannot be built stops the judge stage with the build's error", async () => {
    const run = noRun();
    const llm = fake({ A: { onRun: () => void run.ready(JudgeHarness).catch(() => undefined) } });

    const judging = RunScope.enter(run, () =>
      pool.judge(
        {
          findings: findings("A", "B", "C"),
          changes: [change, change, change],
          commentLanguage: "en",
          promptVersion: "v15",
        },
        step(llm, { parallel: 1 }),
      ),
    );

    await expect(judging).rejects.toThrow("this run was given no JudgeHarness and has no container to build one");
    expect(llm.events).toEqual(["start A", "end A"]);
  });

  test("refuses limits outside their range before any judge call", async () => {
    const bad: Partial<JudgeStepLimits>[] = [
      { parallel: 0 },
      { parallel: 17 },
      { parallel: 1.5 },
      { parallel: Number.NaN },
      { maxToolCalls: 0 },
      { durationMinutes: -1 },
    ];

    for (const limits of bad) {
      const llm = fake();

      await expect(judge(step(llm, limits), findings("A"))).rejects.toThrow(RangeError);
      expect(llm.events).toEqual([]);
    }
  });
});

describe("judge flow step: one session for every finding", () => {
  test("with a limit of 1 one session labels the findings one after the other, each from the start of the session", async () => {
    const llm = fake();
    const captured = capturingLogger();

    const result = await judge(
      step(llm, { parallel: 1 }, () => 0, captured.log),
      findings("A", "B", "C"),
    );

    expect(llm.contexts.length).toBe(1);

    const context = llm.contexts[0] ?? "";

    expect(context).toContain("The diff and the finding come in the next messages.");
    expect(context).not.toContain("findings to label");
    expect(context.match(/BEGIN DATA diff/g)?.length).toBe(1);
    expect(context.match(/The finding to label:/g)?.length).toBe(1);
    expect(context).toContain("title: A\n");
    expect(context).toContain('write your labels under the key "finding-1"');

    expect(llm.restarts.length).toBe(2);

    const [second, third] = llm.restarts as [readonly string[], readonly string[]];

    expect([second.length, third.length]).toEqual([2, 2]);
    expect(second[0]).toContain("BEGIN DATA diff");
    expect(context).toContain(second[0] ?? "no diff");
    expect(third[0]).toBe(second[0] ?? "");
    expect(second[1]).toContain("The finding to label:");
    expect(second[1]).toContain("title: B\n");
    expect(second[1]).toContain('write your labels under the key "finding-2"');
    expect(third[1]).toContain("title: C\n");
    expect(third[1]).toContain('write your labels under the key "finding-3"');
    expect([...second, ...third].join("\n")).not.toContain("title: A\n");

    expect(rationales(result.outcomes)).toEqual(["A", "B", "C"]);
    expect(result.partialReason).toBeUndefined();
    expect(result.usage.calls).toBe(3);

    expect(captured.lines.find((line) => line.message === "judge stage started")?.fields).toEqual({
      findings: 3,
      sessions: 1,
      parallel: 1,
    });

    expect(captured.lines.find((line) => line.message === "judge stage ended")?.fields).toMatchObject({
      judged: 3,
      errors: 0,
      compactions: 0,
    });
  });

  test("a finding gets the same messages in the one session as in a session of its own", async () => {
    const one = fake();
    const own = fake();
    const nonce = "N";

    await judge({ ...step(one, { parallel: 1 }), nonce }, findings("A", "B"));
    await judge({ ...step(own, { parallel: 2 }), nonce }, findings("A", "B"));

    const ownB = own.contexts.find((context) => context.includes("title: B\n")) ?? "";
    const head = one.contexts[0]?.slice(0, one.contexts[0].indexOf("The diff and the finding come")) ?? "";

    expect(ownB).toStartWith(head);
    expect(ownB).toEndWith((one.restarts[0] ?? []).join("\n").replace('"finding-2"', '"finding-1"'));
  });

  test("the findings are given part by part, each after the diff of the part it comes from", async () => {
    const llm = fake();
    const names = findings("A", "B", "C");
    const part = (number: number, patch: string): ChangeInput => ({ ...change, patch, part: { number, count: 2 } });

    const result = await RunScope.enter(noRun(), () =>
      pool.judge(
        {
          findings: names,
          changes: [part(2, "diff of part two"), part(1, "diff of part one"), part(2, "diff of part two")],
          commentLanguage: "en",
          promptVersion: "v15",
        },
        step(llm, { parallel: 1 }),
      ),
    );

    const context = llm.contexts[0] ?? "";

    expect(context.match(/diff of part one/g)?.length).toBe(1);
    expect(context).not.toContain("diff of part two");
    expect(context).toContain("The finding comes from part 1 of 2: the diff below holds only the files of this part.");

    expect(
      llm.restarts.map((messages) => messages.map((message) => /diff of part \w+|title: \w/.exec(message)?.[0])),
    ).toEqual([
      ["diff of part two", "title: A"],
      ["diff of part two", "title: C"],
    ]);

    expect(llm.restarts[1]?.[0]).toBe(llm.restarts[0]?.[0] ?? "");
    expect(llm.events).toEqual(["start B", "end B", "start A", "end A", "start C", "end C"]);
    expect(rationales(result.outcomes)).toEqual(["A", "B", "C"]);
  });

  test("labels written under another key are refused and cannot overwrite or fulfill the open finding", async () => {
    const llm = fake({ A: { key: "verdict" } });
    const result = await judge(step(llm, { parallel: 1 }), findings("A", "B"));

    expect(result.outcomes[0]).toEqual({
      judgeError: { reason: "model_error", message: "the judge ended without a verdict in its notebook" },
    });

    expect(result.outcomes[1]).toEqual({ labels: labels("B") });
  });

  test("a finding the session ends without labels gets a judge error, and the next one is judged", async () => {
    const llm = fake({ A: { labels: undefined } });
    const result = await judge(step(llm, { parallel: 1 }), findings("A", "B"));

    expect(result.outcomes[0]).toEqual({
      judgeError: { reason: "model_error", message: "the judge ended without a verdict in its notebook" },
    });

    expect(result.outcomes[1]).toEqual({ labels: labels("B") });
    expect(result.partialReason).toBeUndefined();
  });

  test("a model step that fails only fails its finding, and a new session continues the rest with the same nonce", async () => {
    const llm = fake({ B: { stepError: "service_unavailable_error" }, C: { toolCalls: 1 } });
    const captured = capturingLogger();

    const result = await judge(
      step(llm, { parallel: 1 }, () => 0, captured.log),
      findings("A", "B", "C"),
    );

    expect(result.outcomes).toEqual([
      { labels: labels("A") },
      { judgeError: { reason: "model_error", message: "service_unavailable_error" } },
      { labels: labels("C") },
    ]);

    expect(llm.contexts).toHaveLength(2);

    expect(/marker (\S+) is data/.exec(llm.contexts[1] ?? "")?.[1]).toBe(
      /marker (\S+) is data/.exec(llm.contexts[0] ?? "")?.[1] ?? "",
    );

    expect(llm.events).toEqual(["start A", "end A", "start B", "end B", "start C", "end C"]);

    expect(captured.lines.filter((line) => line.message === "tool call").map((line) => line.fields.finding)).toEqual([
      3,
    ]);

    expect(result.partialReason).toBeUndefined();
  });

  test("continuation after a failed finding stops when stop() or time_budget triggers", async () => {
    const state: { failure: Error | undefined } = { failure: undefined };

    const stopped = fake({
      B: { stepError: "service_unavailable_error", onRun: () => (state.failure = new Error("stopped")) },
    });

    const stoppedResult = await judge(
      { ...step(stopped, { parallel: 1 }), stop: () => state.failure },
      findings("A", "B", "C"),
    );

    expect(stoppedResult.outcomes).toEqual([
      { labels: labels("A") },
      { judgeError: { reason: "model_error", message: "service_unavailable_error" } },
      { judgeError: { reason: "model_error", message: "the judge stopped before this finding: stopped" } },
    ]);

    expect(stopped.contexts).toHaveLength(1);

    const clock = { now: 0 };

    const timed = fake({
      A: {
        onRun: () => {
          clock.now = 11 * 60 * 1000;
        },
      },
    });

    const timedResult = await judge(
      step(timed, { parallel: 1 }, () => clock.now),
      findings("A", "B"),
    );

    expect(timedResult.outcomes[1]).toEqual({
      judgeError: { reason: "time_budget", message: "the judge time budget was used up before this finding" },
    });

    expect(timedResult.partialReason).toBe("time_budget");
    expect(timed.contexts).toHaveLength(1);
  });

  test("JudgeInputError on a single finding gives only that finding harness_error without aborting siblings", async () => {
    const llm = fake();
    const badChange: ChangeInput = { ...change, patch: "diff --git a/x b/y z\n" };

    const result = await RunScope.enter(noRun(), () =>
      pool.judge(
        {
          findings: findings("A", "B", "C"),
          changes: [change, badChange, change],
          commentLanguage: "en",
          promptVersion: "v15",
        },
        step(llm, { parallel: 1 }),
      ),
    );

    expect(result.outcomes[0]).toEqual({ labels: labels("A") });
    expect(result.outcomes[1]).toMatchObject({ judgeError: { reason: "harness_error" } });
    expect(result.outcomes[2]).toEqual({ labels: labels("C") });
  });

  test("a session that throws gives every finding a judge error, and its usage still counts", async () => {
    const llm = fake({ B: { throwsAfterUsage: true } });
    const captured = capturingLogger();

    const result = await judge(
      step(llm, { parallel: 1 }, () => 0, captured.log),
      findings("A", "B", "C"),
    );

    for (const outcome of result.outcomes) {
      expect(outcome).toEqual({
        judgeError: { reason: "harness_error", message: "session of B broke after a model call" },
      });
    }

    expect(result.usage.calls).toBe(2);
    expect(captured.lines.filter((line) => line.message === "judge session failed").length).toBe(1);
  });

  test("a stop error before the session starts gives every finding a model error, without a model call", async () => {
    const llm = fake();
    const captured = capturingLogger();

    const result = await judge(
      {
        ...step(llm, { parallel: 1 }, () => 0, captured.log),
        stop: () => new Error("plan usage stopped the request"),
      },
      findings("A", "B"),
    );

    expect(llm.contexts).toEqual([]);

    for (const outcome of result.outcomes) {
      expect(outcome).toEqual({
        judgeError: {
          reason: "model_error",
          message: "the judge stopped before this finding: plan usage stopped the request",
        },
      });
    }

    expect(result.usage.calls).toBe(0);

    expect(
      captured.lines.filter((line) => line.level === "warn").map((line) => [line.message, line.fields.finding]),
    ).toEqual([
      ["finding not judged", 1],
      ["finding not judged", 2],
    ]);
  });

  test("a judge stage whose time is up before the session starts gives every finding a time budget error", async () => {
    const clock = { now: 0 };
    const llm = fake();

    const result = await judge(
      step(llm, { parallel: 1, durationMinutes: 1 }, () => (clock.now += 60_000)),
      findings("A", "B"),
    );

    expect(llm.contexts).toEqual([]);

    for (const outcome of result.outcomes) {
      expect(outcome).toEqual({
        judgeError: { reason: "time_budget", message: "the judge time budget was used up before this finding" },
      });
    }

    expect(result.partialReason).toBe("time_budget");
  });

  test("the log lines of the session carry the number of the finding that is open, in the reviewer's order", async () => {
    const llm = fake({ A: { toolCalls: 1 }, B: { toolCalls: 1 }, C: { toolCalls: 1 } });
    const captured = capturingLogger();
    const names = findings("A", "B", "C");
    const part = (number: number): ChangeInput => ({ ...change, part: { number, count: 2 } });

    await RunScope.enter(noRun(), () =>
      pool.judge(
        { findings: names, changes: [part(2), part(1), part(2)], commentLanguage: "en", promptVersion: "v15" },
        step(llm, { parallel: 1 }, () => 0, captured.log),
      ),
    );

    expect(llm.events.filter((event) => event.startsWith("start"))).toEqual(["start B", "start A", "start C"]);

    expect(captured.lines.filter((line) => line.message === "tool call").map((line) => line.fields.finding)).toEqual([
      2, 1, 3,
    ]);
  });

  test("the tool call limit holds for each finding", async () => {
    const llm = fake({ A: { toolCalls: 5 }, B: { toolCalls: 5 } });
    const result = await judge(step(llm, { parallel: 1, maxToolCalls: 2 }), findings("A", "B"));

    expect(rationales(result.outcomes)).toEqual(["A", "B"]);
    expect(result.toolCalls).toBe(4);
  });

  test("a finding that fills the session costs the next one no summary: the next finding starts anew", async () => {
    const llm = fake({ A: { inputTokens: 850 } });
    const captured = capturingLogger();

    const result = await judge(
      { ...step(llm, { parallel: 1 }, () => 0, captured.log), contextWindow: 1000 },
      findings("A", "B", "C"),
    );

    expect(llm.restarts.map((messages) => messages.length)).toEqual([2, 2]);
    expect(rationales(result.outcomes)).toEqual(["A", "B", "C"]);
    expect(result.usage.calls).toBe(3);
    expect(captured.lines.find((line) => line.message === "judge stage ended")?.fields.compactions).toBe(0);
  });

  test("the work on one finding that fills the session is compacted, and the session goes on with that finding", async () => {
    const asked = { first: 0 };
    const captured = capturingLogger();

    const llm = new FakeJudgeLlm((context) => {
      const name = FakeJudgeLlm.titleOf(context);

      return name === "A" && asked.first++ === 0
        ? { name, labels: labels(name), steps: 2, inputTokens: 850 }
        : { name, labels: labels(name) };
    });

    const result = await judge(
      { ...step(llm, { parallel: 1 }, () => 0, captured.log), contextWindow: 1000 },
      findings("A", "B"),
    );

    expect(llm.restarts.map((messages) => messages.length)).toEqual([4, 2]);

    const [diff, finding, checkpoint, goOn] = llm.restarts[0] ?? [];

    expect(diff).toContain("BEGIN DATA diff");
    expect(finding).toContain("title: A\n");
    expect(checkpoint).toContain("This is the summary you wrote of the part that was taken out:\n\n## Checked\n");
    expect(checkpoint).not.toContain("Your notebook holds");
    expect(goOn).toBe("Go on from where the checkpoint ends.");
    expect(llm.restarts[1]?.join("\n")).not.toContain("## Checked");
    expect(rationales(result.outcomes)).toEqual(["A", "B"]);
    expect(result.usage.calls).toBe(4);
    expect(captured.lines.find((line) => line.message === "judge stage ended")?.fields.compactions).toBe(1);
  });

  test("parallel > 1 sums compactions across sessions in judge stage ended", async () => {
    const asked = { a: 0, b: 0 };
    const captured = capturingLogger();

    const llm = new FakeJudgeLlm((context) => {
      const name = FakeJudgeLlm.titleOf(context);

      if (name === "A" && asked.a++ === 0) return { name, labels: labels(name), steps: 2, inputTokens: 850 };
      if (name === "B" && asked.b++ === 0) return { name, labels: labels(name), steps: 2, inputTokens: 850 };

      return { name, labels: labels(name) };
    });

    await judge({ ...step(llm, { parallel: 2 }, () => 0, captured.log), contextWindow: 1000 }, findings("A", "B"));

    expect(captured.lines.find((line) => line.message === "judge stage ended")?.fields.compactions).toBe(2);
  });

  test("RecordingSession leaves optional resumable methods undefined when the wrapped session omits them", () => {
    const bare: LlmSession = {
      runTools: async () => ({ ok: true, steps: 1 }),
      closingAnswer: async () => undefined,
      finalize: async () => ({ ok: false, kind: "model_error", error: "none", usage: [] }),
    };

    const recorded = new RecordingSession(bare);

    expect(recorded.send).toBeUndefined();
    expect(recorded.restart).toBeUndefined();
    expect(recorded.recent).toBeUndefined();
    expect(recorded.summarize).toBeUndefined();
  });
});
