import { Inject, Service } from "@asenajs/ioc";
import {
  type HarnessLogger,
  HarnessPool,
  type PoolSkip,
  type PoolTask,
  RunScope,
  UsageTally,
} from "@kerpetensh/harness-kit";
import type { z } from "zod";
import { judgeLimitsSchema } from "../../capability/config/schemas/config-schema.ts";
import { Telemetry } from "../../capability/telemetry/Telemetry.ts";
import type { AgentCall } from "../../capability/telemetry/types/telemetry.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { deadlines, usageEntry } from "../harnesses-utils.ts";
import type { ChangeInput, ReviewerFinding } from "../review/types/review.ts";
import type { RoleHarnessOptions } from "../types/harnesses.ts";
import { FindingLog } from "./FindingLog.ts";
import { JudgeHarness } from "./JudgeHarness.ts";
import { RecordingLlm } from "./RecordingLlm.ts";
import { extraJudgeOutput } from "./schemas/extra-judge-output-schema.ts";
import { judgeOutput } from "./schemas/judge-output-schema.ts";
import type {
  ExtraJudgeOutput,
  ExtraJudgeStepRequest,
  FlowStepLimitReason,
  JudgedItem,
  JudgeEntry,
  JudgeError,
  JudgeItem,
  JudgeOutcome,
  JudgeRun,
  JudgeSessionRun,
  JudgeSlot,
  JudgeStepLimits,
  JudgeStepOptions,
  JudgeStepRequest,
  JudgeStepResult,
  JudgeStepState,
  LoggedLabels,
} from "./types/judge.ts";

/**
 * Has the judge label the findings: with `parallel` 1 in one session, else each in a session of its own, where a
 * failed call gives its finding a judge error. All sessions of a review share one nonce, so they start alike.
 */
@Service("kerpeten:judge-pool")
export class JudgePool {
  private static readonly FLOW_STEP_LIMITS: ReadonlySet<string> = new Set(["time_budget"]);

  @Inject(JudgeHarness)
  private readonly harness!: JudgeHarness;

  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

  public judge(request: JudgeStepRequest, options: JudgeStepOptions): Promise<JudgeStepResult> {
    return this.judged(request, options, judgeOutput);
  }

  /** Has the judge say of findings of extra reviews only whether each is valid. */
  public async judgeExtra(
    request: ExtraJudgeStepRequest,
    options: JudgeStepOptions,
  ): Promise<JudgeStepResult<ExtraJudgeOutput>> {
    if (request.extraReviews.length !== request.findings.length) {
      throw new Error(
        `the judge flow step got ${request.findings.length} findings and ${request.extraReviews.length} extra reviews`,
      );
    }

    return this.judged(request, options, extraJudgeOutput);
  }

  private async judged<Labels extends LoggedLabels>(
    request: JudgeStepState["request"],
    options: JudgeStepOptions,
    answer: z.ZodType<Labels>,
  ): Promise<JudgeStepResult<Labels>> {
    this.checkLimits(options.limits);

    if (request.changes.length !== request.findings.length) {
      throw new Error(
        `the judge flow step got ${request.findings.length} findings and ${request.changes.length} changes`,
      );
    }

    const { limits, llm, log, now } = options;

    const state: JudgeStepState<Labels> = {
      answer,
      request,
      options: { ...options, nonce: options.nonce ?? crypto.randomUUID() },
      window: deadlines(now(), limits.durationMinutes),
      toolCalls: 0,
    };

    const sessions = limits.parallel === 1 ? 1 : request.findings.length;

    log.info("judge stage started", {
      findings: request.findings.length,
      sessions,
      parallel: Math.min(limits.parallel, sessions),
    });

    if (limits.parallel === 1) return this.inOneSession(state);

    const pool = new HarnessPool<ReviewerFinding, JudgeSlot<Labels>>(
      {
        run: (finding, task) => this.judgeOne(state, finding, task),
        failed: (finding, error, task) => this.failed(state, finding, error, task),
        skipped: (finding, why, task) => this.skipped(state, finding, why, task.index),
      },
      {
        parallel: limits.parallel,
        deadline: state.window.stepDeadline,
        now,
        ...(options.stop === undefined ? {} : { stop: options.stop }),
      },
    );

    const { results: slots, usage } = await pool.run(request.findings);

    const partialReason = slots.find((slot) => slot.limit !== undefined)?.limit;
    const compactions = slots.reduce((total, slot) => total + slot.compactions, 0);

    const totals = usage.totals;

    log.info("judge stage ended", {
      judged: slots.filter((slot) => "labels" in slot.outcome).length,
      errors: slots.filter((slot) => "judgeError" in slot.outcome).length,
      input_tokens: totals.inputTokens,
      compactions,
      partial: partialReason,
    });

    return {
      outcomes: slots.map((slot) => slot.outcome),
      usage: usageEntry("judge", llm.provider, llm.model, totals),
      toolCalls: state.toolCalls,
      unknownUsageCalls: totals.unknownCounts,
      partialReason,
    };
  }

  /** One session labels every finding in turn; a failed finding starts a new session for those after it. */
  private async inOneSession<Labels extends LoggedLabels>(
    state: JudgeStepState<Labels>,
  ): Promise<JudgeStepResult<Labels>> {
    const { request, options } = state;
    const { llm, log } = options;
    const usage = new UsageTally();
    const stopped = options.stop?.();

    if (stopped !== undefined) return this.notStarted(state, { kind: "stopped", error: stopped });

    if (options.now() >= state.window.stepDeadline) return this.notStarted(state, { kind: "deadline" });

    const outcomes: (JudgeOutcome<Labels> | undefined)[] = Array.from(
      { length: request.findings.length },
      () => undefined,
    );

    let remaining: readonly JudgeEntry[] = request.findings.map((finding, index) => ({
      item: {
        finding,
        change: request.changes[index] as ChangeInput,
        ...this.extraReview(state, index),
        number: index + 1,
      },
      index,
    }));

    let toolCalls = 0;
    let partialReason: FlowStepLimitReason | undefined;
    let compactions = 0;

    while (remaining.length > 0) {
      const recorder = new RecordingLlm(llm);

      let run: JudgeSessionRun<Labels>;

      try {
        const only = remaining.length === 1 ? (remaining[0] as JudgeEntry).index + 1 : undefined;
        const items = remaining.map((entry) => entry.item);

        run = await this.telemetry.agent(
          {
            name: "judge",
            model: llm.model,
            promptVersion: request.promptVersion,
            findings: items.length,
            ...(only === undefined ? {} : { finding: only, ...this.extraName(state, only - 1) }),
          },
          (events) =>
            this.harness.judgeAll(
              { items, commentLanguage: request.commentLanguage, promptVersion: request.promptVersion },
              {
                ...this.sessionOptions(state, recorder, only === undefined ? log : this.findingLog(state, only - 1)),
                events,
              },
              state.answer,
            ),
        );
      } catch (error) {
        RunScope.find()?.throwFailure();

        usage.add(recorder.started?.usage.calls ?? []);

        const message = errorMessage(error);

        log.warn("judge session failed", { error: message });

        for (const entry of remaining) outcomes[entry.index] = { judgeError: { reason: "harness_error", message } };

        toolCalls += recorder.started?.toolCalls ?? 0;

        break;
      }

      usage.add(recorder.started?.usage.calls ?? []);
      toolCalls += run.toolCalls;
      compactions += run.compactions;

      const unreached: JudgeEntry[] = [];
      let reachedCount = 0;

      for (const [position, entry] of remaining.entries()) {
        const judged = run.items[position] as JudgedItem<Labels>;

        if (judged.reached) {
          reachedCount++;
          outcomes[entry.index] = judged.outcome;
          this.logOutcome(this.findingLog(state, entry.index), entry.item.finding, judged.outcome);
          partialReason ??= this.outcomeLimit(judged);
        } else {
          unreached.push(entry);
        }
      }

      if (unreached.length === 0) break;

      const stopError = options.stop?.();
      const timedOut = options.now() >= state.window.stepDeadline;

      if (reachedCount === 0 || run.partialReason === "time_budget" || stopError !== undefined || timedOut) {
        for (const entry of remaining) {
          if (outcomes[entry.index] !== undefined) continue;

          const position = remaining.indexOf(entry);
          const judged = run.items[position] as JudgedItem<Labels>;

          if (stopError !== undefined) {
            const slot = this.skipped(state, entry.item.finding, { kind: "stopped", error: stopError }, entry.index);

            outcomes[entry.index] = slot.outcome;
          } else if (timedOut && run.partialReason !== "time_budget") {
            const slot = this.skipped(state, entry.item.finding, { kind: "deadline" }, entry.index);

            outcomes[entry.index] = slot.outcome;
            partialReason ??= slot.limit;
          } else {
            outcomes[entry.index] = judged.outcome;
            this.logOutcome(this.findingLog(state, entry.index), entry.item.finding, judged.outcome);
            partialReason ??= this.outcomeLimit(judged);
          }
        }

        break;
      }

      log.warn("judge session ended early, a new session goes on", {
        remaining: unreached.length,
        error: run.partialReason,
      });

      remaining = unreached;
    }

    const finalOutcomes: readonly JudgeOutcome<Labels>[] = outcomes.map(
      (outcome) => outcome ?? { judgeError: { reason: "harness_error", message: "the judge session gave no outcome" } },
    );

    const totals = usage.totals;

    log.info("judge stage ended", {
      judged: finalOutcomes.filter((outcome) => "labels" in outcome).length,
      errors: finalOutcomes.filter((outcome) => "judgeError" in outcome).length,
      input_tokens: totals.inputTokens,
      compactions,
      partial: partialReason,
    });

    return {
      outcomes: finalOutcomes,
      usage: usageEntry("judge", llm.provider, llm.model, totals),
      toolCalls,
      unknownUsageCalls: totals.unknownCounts,
      partialReason,
    };
  }

  private outcomeLimit(item: JudgedItem<unknown>): FlowStepLimitReason | undefined {
    return "judgeError" in item.outcome
      ? (this.flowStepLimit(item.outcome.judgeError.reason) ?? this.flowStepLimit(item.partialReason))
      : undefined;
  }

  /** The one session did not start, for the stop probe gave an error or the time was up: no finding is judged. */
  private notStarted(state: JudgeStepState<unknown>, why: PoolSkip): JudgeStepResult<never> {
    const { request, options } = state;
    const slots = request.findings.map((finding, index) => this.skipped(state, finding, why, index));

    return {
      outcomes: slots.map((slot) => slot.outcome),
      usage: usageEntry("judge", options.llm.provider, options.llm.model, new UsageTally().totals),
      toolCalls: 0,
      unknownUsageCalls: 0,
      partialReason: slots.find((slot) => slot.limit !== undefined)?.limit,
    };
  }

  private sessionOptions(state: JudgeStepState<unknown>, llm: RecordingLlm, log: HarnessLogger): RoleHarnessOptions {
    const { limits, now } = state.options;

    return {
      llm,
      limits: { ...(limits.maxToolCalls === undefined ? {} : { maxToolCalls: limits.maxToolCalls }), ...state.window },
      now,
      log,
      ...(state.options.nonce === undefined ? {} : { nonce: state.options.nonce }),
      ...(state.options.contextWindow === undefined ? {} : { contextWindow: state.options.contextWindow }),
      ...(state.options.tools === undefined ? {} : { tools: state.options.tools }),
    };
  }

  private logOutcome(
    log: FindingLog,
    finding: ReviewerFinding,
    outcome: JudgeOutcome<LoggedLabels>,
    ms?: number,
  ): void {
    if ("labels" in outcome) {
      const { verdict, impact, trigger, origin } = outcome.labels;

      log.info("finding judged", { file: finding.file, verdict, impact, trigger, origin, ms });
    } else {
      log.info("finding not judged", { file: finding.file, reason: outcome.judgeError.reason, ms });
    }
  }

  private findingLog({ options, request }: JudgeStepState<unknown>, index: number): FindingLog {
    return new FindingLog(options.log, index + 1, request.extraReviews?.[index]?.name);
  }

  private extraReview({ request }: JudgeStepState<unknown>, index: number): Pick<JudgeItem, "extraReview"> {
    const extraReview = request.extraReviews?.[index];

    return extraReview === undefined ? {} : { extraReview };
  }

  private extraName(state: JudgeStepState<unknown>, index: number): Pick<AgentCall, "extraReview"> {
    const { extraReview } = this.extraReview(state, index);

    return extraReview === undefined ? {} : { extraReview: extraReview.name };
  }

  private async judgeOne<Labels extends LoggedLabels>(
    state: JudgeStepState<Labels>,
    finding: ReviewerFinding,
    task: PoolTask,
  ): Promise<JudgeSlot<Labels>> {
    const { options } = state;
    const log = this.findingLog(state, task.index);
    const start = options.now();

    log.info("judging finding", { of: state.request.findings.length, file: finding.file });

    const recorder = new RecordingLlm(options.llm);

    try {
      const slot = await this.call(state, finding, task.index, recorder, log);

      this.logOutcome(log, finding, slot.outcome, options.now() - start);

      return slot;
    } finally {
      task.usage.add(recorder.started?.usage.calls ?? []);
    }
  }

  private async call<Labels>(
    state: JudgeStepState<Labels>,
    finding: ReviewerFinding,
    index: number,
    recorder: RecordingLlm,
    log: FindingLog,
  ): Promise<JudgeSlot<Labels>> {
    const { request, options } = state;
    const { limits } = options;

    let run: JudgeRun<Labels>;

    try {
      const { commentLanguage, promptVersion } = request;

      run = await this.telemetry.agent(
        {
          name: "judge",
          model: options.llm.model,
          promptVersion,
          finding: index + 1,
          findings: 1,
          ...this.extraName(state, index),
        },
        (events) =>
          this.harness.judge(
            {
              finding,
              change: request.changes[index] as ChangeInput,
              ...this.extraReview(state, index),
              commentLanguage,
              promptVersion,
            },
            { ...this.sessionOptions(state, recorder, log), events },
            state.answer,
          ),
      );
    } catch (error) {
      state.toolCalls += Math.min(recorder.started?.toolCalls ?? 0, limits.maxToolCalls ?? Number.POSITIVE_INFINITY);

      log.warn("judge call failed", { file: finding.file, error: errorMessage(error) });

      return {
        outcome: { judgeError: { reason: "harness_error", message: errorMessage(error) } },
        limit: undefined,
        compactions: 0,
      };
    }

    state.toolCalls += run.toolCalls;

    if (run.completed) return { outcome: { labels: run.labels }, limit: undefined, compactions: run.compactions };

    const limit = this.flowStepLimit(run.judgeError.reason) ?? this.flowStepLimit(run.partialReason);

    return { outcome: { judgeError: run.judgeError }, limit, compactions: run.compactions };
  }

  private failed(
    state: JudgeStepState<unknown>,
    finding: ReviewerFinding,
    error: unknown,
    task: PoolTask,
  ): JudgeSlot<never> {
    this.findingLog(state, task.index).warn("judge call failed", { file: finding.file, error: errorMessage(error) });

    return {
      outcome: { judgeError: { reason: "harness_error", message: errorMessage(error) } },
      limit: undefined,
      compactions: 0,
    };
  }

  private skipped(
    state: JudgeStepState<unknown>,
    finding: ReviewerFinding,
    why: PoolSkip,
    index: number,
  ): JudgeSlot<never> {
    const log = this.findingLog(state, index);

    if (why.kind === "stopped") {
      const message = `the judge stopped before this finding: ${errorMessage(why.error)}`;

      log.warn("finding not judged", { file: finding.file, reason: "model_error", error: errorMessage(why.error) });

      return { outcome: { judgeError: { reason: "model_error", message } }, limit: undefined, compactions: 0 };
    }

    const reason: FlowStepLimitReason = "time_budget";

    log.warn("finding not judged", { file: finding.file, reason });

    const judgeError: JudgeError = { reason, message: "the judge time budget was used up before this finding" };

    return { outcome: { judgeError }, limit: reason, compactions: 0 };
  }

  private flowStepLimit(reason: string | undefined): FlowStepLimitReason | undefined {
    return reason !== undefined && JudgePool.FLOW_STEP_LIMITS.has(reason) ? (reason as FlowStepLimitReason) : undefined;
  }

  private checkLimits(limits: JudgeStepLimits): void {
    const checked = judgeLimitsSchema.safeParse({
      max_judge_parallel: limits.parallel,
      max_judge_tool_calls: limits.maxToolCalls,
      max_judge_duration_minutes: limits.durationMinutes,
    });

    if (!checked.success) throw new RangeError(`judge limits out of range: ${checked.error.message}`);
  }
}
