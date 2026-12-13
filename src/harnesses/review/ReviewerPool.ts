import { Inject, Service } from "@asenajs/ioc";
import {
  type HarnessLogger,
  HarnessPool,
  type PartialReason,
  type PoolSkip,
  type PoolTask,
  RunScope,
  UsageTally,
} from "@kerpetensh/harness-kit";
import { reviewerLimitsSchema } from "../../capability/config/schemas/config-schema.ts";
import type { DiffGroup } from "../../layer/change/types/group.ts";
import { cut, errorMessage } from "../../text/text-utils.ts";
import { deadlines, usageEntry } from "../harnesses-utils.ts";
import { RecordingLlm } from "../judge/RecordingLlm.ts";
import type { Deadlines } from "../types/harnesses.ts";
import { PartLog } from "./PartLog.ts";
import { ReadPages } from "./ReadPages.ts";
import { ReviewerContext } from "./ReviewerContext.ts";
import { ReviewerHarness } from "./ReviewerHarness.ts";
import { ReviewerPair } from "./ReviewerPair.ts";
import { unreadDiff } from "./review-utils.ts";
import type {
  DiffPart,
  DiscussedFinding,
  NotReviewedFile,
  NotReviewedReason,
  PartCut,
  PartRun,
  RestOfParts,
  ReviewedPart,
  ReviewedParts,
  ReviewerHarnessOptions,
  ReviewerJob,
  ReviewerRequest,
  ReviewerRun,
  ReviewerSlot,
  ReviewerStage,
  ReviewerStageLimits,
  ReviewerStageOptions,
  ReviewerStageRequest,
  ReviewPart,
  SessionParts,
  SessionSlot,
  SlotOutcome,
} from "./types/review.ts";

/**
 * Runs the reviewer on the parts of a change, each in a session of its own or, with `parallel` 1, all in one. All
 * sessions share one nonce, so they start alike. A session of several parts that dies is followed by one new one.
 */
@Service("kerpeten:reviewer-pool")
export class ReviewerPool {
  private static readonly STOPPED_EARLY: ReadonlySet<PartialReason> = new Set(["time_budget", "model_error"]);

  private static readonly DETERMINISTIC_ERROR =
    /\b(401|403|404)\b|unauthorized|authentication|invalid[\s_-]*api[\s_-]*key|permission_error|insufficient_quota|billing|quota|account.*suspended/i;

  @Inject(ReviewerHarness)
  private readonly harness!: ReviewerHarness;

  /**
   * The size in characters of what every session of a review of `base` starts with before any diff. The parts of the
   * diff are sized by what this leaves of the context window (`SessionDiffLimits`).
   */
  public startChars(base: ReviewerStageRequest["base"]): number {
    return this.harness.startChars({ ...base, parts: [] });
  }

  /** The stage of a judge replay: every part with its request and no finding; no reviewer session runs. */
  public replayed(request: ReviewerStageRequest, llm: ReviewerStageOptions["llm"]): ReviewerStage {
    const patchLimit = request.patchLimit ?? ReviewerContext.SPEC.MAX_PATCH_CHARS;
    const jobs = request.groups.map((group, index) => this.job(group, index, patchLimit));
    const counts = { findings: [], toolCalls: 0, steps: 0 };
    const outcome: SlotOutcome = { status: "reviewed", reason: undefined, partialReason: undefined, completed: true };

    return {
      completed: true,
      findings: [],
      partialReason: undefined,
      error: undefined,
      usage: usageEntry("reviewer", llm.provider, llm.model, new UsageTally([]).totals),
      unknownUsageCalls: 0,
      toolCalls: 0,
      steps: 0,
      promptVersion: request.base.promptVersion,
      parts: jobs.map((job) => this.slot(job, counts, outcome).part),
      inputs: jobs.map((job) => this.request(request.base, job, jobs.length)),
      notReviewed: [],
      compactions: 0,
    };
  }

  public async review(request: ReviewerStageRequest, options: ReviewerStageOptions): Promise<ReviewerStage> {
    this.checkLimits(options.limits);

    if (request.groups.length === 0) throw new Error("the reviewer flow step got no group to review");

    const { limits, llm, log } = options;
    const window = deadlines(limits.start, limits.durationMinutes);
    const patchLimit = request.patchLimit ?? ReviewerContext.SPEC.MAX_PATCH_CHARS;
    const jobs = request.groups.map((group, index) => this.job(group, index, patchLimit));
    const paired = options.doubleHunks || options.secondReviewer !== undefined;
    const sessions = (limits.parallel === 1 ? 1 : jobs.length) * (paired ? 2 : 1);

    log.info("reviewer stage started", {
      parts: jobs.length,
      sessions,
      parallel: Math.min(limits.parallel, jobs.length),
    });

    const shared = { ...options, nonce: options.nonce ?? crypto.randomUUID() };

    const run = (settings: ReviewerStageOptions, promptVersion?: string, titles?: readonly DiscussedFinding[]) => {
      const known = titles === undefined ? request.base.known : [...request.base.known, ...titles];

      const input =
        promptVersion === undefined ? request : { ...request, base: { ...request.base, promptVersion, known } };

      log.info("reviewer model", { model: settings.llm.model, prompt: input.base.promptVersion });

      return limits.parallel === 1
        ? this.inOneSession(input, settings, window, jobs)
        : this.inSessions(input, settings, window, jobs);
    };

    const { slots, usage, compactions, secondUsage } = paired
      ? await new ReviewerPair(shared).review(run)
      : await run(shared);

    const totals = usage.totals;
    const other = options.secondReviewer?.llm;
    const completed = slots.some((slot) => slot.completed);
    const parts = slots.map((slot) => slot.part);

    return {
      completed,
      findings: parts.flatMap((part) => part.findings),
      partialReason: slots.find((slot) => slot.partialReason !== undefined)?.partialReason,
      error: completed ? undefined : slots.find((slot) => slot.error !== undefined)?.error,
      usage: usageEntry("reviewer", llm.provider, llm.model, totals),
      ...(other && secondUsage
        ? { secondUsage: usageEntry("reviewer", other.provider, other.model, secondUsage.totals) }
        : {}),
      unknownUsageCalls: totals.unknownCounts + (secondUsage?.totals.unknownCounts ?? 0),
      toolCalls: parts.reduce((total, part) => total + part.toolCalls, 0),
      steps: parts.reduce((total, part) => total + part.steps, 0),
      promptVersion: request.base.promptVersion,
      parts,
      inputs: jobs.map((job) => this.request(request.base, job, jobs.length)),
      notReviewed: slots.flatMap((slot) => slot.notReviewed),
      compactions,
    };
  }

  private async inSessions(
    request: ReviewerStageRequest,
    options: ReviewerStageOptions,
    window: Deadlines,
    jobs: readonly ReviewerJob[],
  ): Promise<ReviewedParts> {
    const { limits, now } = options;
    const counted = { compactions: 0 };

    const pool = new HarnessPool<ReviewerJob, ReviewerSlot>(
      {
        run: async (job, task) => {
          const { slot, compactions } = await this.reviewOne(request, options, window, jobs.length, job, task);

          counted.compactions += compactions;

          return slot;
        },
        failed: (job, error) => this.failed(options, jobs.length, job, error),
        skipped: (job, why) => this.skipped(options, jobs.length, job, why),
      },
      {
        parallel: limits.parallel,
        deadline: window.stepDeadline,
        now,
        ...(options.stop === undefined ? {} : { stop: options.stop }),
      },
    );

    const { results: slots, usage } = await pool.run(jobs);

    return { slots, usage, compactions: counted.compactions };
  }

  /**
   * One session gets every part, one after the other. A finding is listed under the part that holds its file, also
   * when the session wrote it while a later part was open; a part the session never reached is not started.
   */
  private async inOneSession(
    request: ReviewerStageRequest,
    options: ReviewerStageOptions,
    window: Deadlines,
    jobs: readonly ReviewerJob[],
  ): Promise<ReviewedParts> {
    const { log } = options;
    const count = jobs.length;
    const pages = new ReadPages(options.followUp);
    const recorder = new RecordingLlm(options.llm, (result) => pages.record(result));
    const usage = new UsageTally();
    const only = count === 1 ? jobs[0] : undefined;
    const stopped = options.stop?.();

    const early: PoolSkip | undefined =
      stopped !== undefined
        ? { kind: "stopped", error: stopped }
        : options.now() >= window.stepDeadline
          ? { kind: "deadline" }
          : undefined;

    if (early !== undefined) {
      const slots = jobs.map((job) => this.skipped(options, count, job, early));

      return { slots, usage, compactions: 0 };
    }

    log.info("reviewing change in one session", {
      parts: count,
      chars: jobs.reduce((total, job) => total + job.group.chars, 0),
    });

    let run: SessionParts;

    try {
      run = await this.harness.reviewParts(
        { ...request.base, parts: jobs.map((job) => this.diffPart(job, count)) },
        this.sessionOptions(
          options,
          window,
          recorder,
          only === undefined ? log : this.partLog(options, 1, only),
          pages,
        ),
      );
    } catch (error) {
      RunScope.find()?.throwFailure();

      usage.add(recorder.started?.usage.calls ?? []);

      const toolCalls = recorder.started?.toolCalls ?? 0;
      const slots = jobs.map((job, index) => this.failed(options, count, job, error, index === 0 ? toolCalls : 0));

      return { slots, usage, compactions: 0 };
    }

    usage.add(recorder.started?.usage.calls ?? []);

    const open = run.parts.length - 1;

    if (
      count > 1 &&
      run.partialReason === "model_error" &&
      open >= 0 &&
      !this.isDeterministicError(run.error) &&
      this.timeLeft(options, window)
    ) {
      log.warn("reviewer session ended early, a new session goes on", { part: open + 1, error: run.error });

      const nextPages = new ReadPages(options.followUp);

      const again = new RecordingLlm(options.llm, (result) => {
        pages.record(result);
        nextPages.record(result);
      });

      const rest: RestOfParts = {
        jobs: jobs.slice(open),
        count,
        priorFindings: run.parts.flatMap((part) => part.findings),
      };

      const next = await this.goneOn(request, options, window, rest, again, nextPages);

      usage.add(again.started?.usage.calls ?? []);

      if (next !== undefined) run = this.joined(run, next, open);
    }

    const slots = jobs.map((job, index) => {
      const part = run.parts[index];

      if (part === undefined) {
        return this.skipped(
          options,
          count,
          job,
          run.partialReason === "time_budget"
            ? { kind: "deadline" }
            : { kind: "stopped", error: new Error(run.error ?? "the session ended") },
        );
      }

      const unanswered = part.partialReason === "model_error" && part.findings.length === 0;

      const slot = this.ran(
        job,
        {
          completed: !unanswered,
          findings: part.findings,
          partialReason: part.partialReason,
          error: part.partialReason === "model_error" ? run.error : undefined,
          toolCalls: part.toolCalls,
          steps: part.steps,
        },
        pages,
      );

      this.logPart(this.partLog(options, count, job), slot);

      return slot;
    });

    return { slots: this.atHome(jobs, slots), usage, compactions: run.compactions };
  }

  private timeLeft(options: ReviewerStageOptions, window: Deadlines): boolean {
    return options.stop?.() === undefined && options.now() < window.stepDeadline;
  }

  private isDeterministicError(error: string | undefined): boolean {
    return error !== undefined && ReviewerPool.DETERMINISTIC_ERROR.test(error);
  }

  /**
   * A new session from the open part. Earlier parts' findings are given as known so they are not written again;
   * a session that throws gives nothing.
   */
  private async goneOn(
    request: ReviewerStageRequest,
    options: ReviewerStageOptions,
    window: Deadlines,
    rest: RestOfParts,
    llm: RecordingLlm,
    pages: ReadPages,
  ): Promise<SessionParts | undefined> {
    const written = rest.priorFindings.map((finding) => ({ title: finding.title, file: finding.file }));

    try {
      return await this.harness.reviewParts(
        {
          ...request.base,
          known: [...request.base.known, ...written],
          parts: rest.jobs.map((job) => this.diffPart(job, rest.count)),
          oneSession: rest.count > 1,
        },
        this.sessionOptions(options, window, llm, options.log, pages),
      );
    } catch (error) {
      RunScope.find()?.throwFailure();

      options.log.warn("reviewer session failed", { error: errorMessage(error) });

      return undefined;
    }
  }

  /** The run of two sessions as one: `next` began at the part `open` of `first`, which both worked on. */
  private joined(first: SessionParts, next: SessionParts, open: number): SessionParts {
    const before = first.parts[open];
    const [after, ...later] = next.parts;

    const shared: ReviewedPart[] =
      before === undefined || after === undefined
        ? [...(before === undefined ? [] : [before])]
        : [
            {
              partialReason: after.partialReason,
              findings: [...before.findings, ...after.findings],
              toolCalls: before.toolCalls + after.toolCalls,
              steps: before.steps + after.steps,
            },
          ];

    return {
      parts: [...first.parts.slice(0, open), ...shared, ...later],
      partialReason: next.partialReason,
      error: next.error,
      compactions: first.compactions + next.compactions,
    };
  }

  /** Moves each finding to the part that holds its file; a finding on a file of no part stays where it was written. */
  private atHome(jobs: readonly ReviewerJob[], slots: readonly ReviewerSlot[]): ReviewerSlot[] {
    const home = new Map<string, number>();

    for (const job of jobs) for (const path of this.paths(job.group)) home.set(path, job.number);

    const placed = slots.flatMap((slot) =>
      slot.part.findings.map((finding) => ({ finding, part: home.get(finding.file) ?? slot.part.number })),
    );

    return slots.map((slot) => ({
      ...slot,
      part: {
        ...slot.part,
        findings: placed.filter((entry) => entry.part === slot.part.number).map((entry) => entry.finding),
      },
    }));
  }

  private sessionOptions(
    options: ReviewerStageOptions,
    window: Deadlines,
    llm: RecordingLlm,
    log: HarnessLogger,
    pages: ReadPages,
  ): ReviewerHarnessOptions {
    const { limits, now } = options;

    return {
      llm,
      limits: { ...(limits.maxToolCalls === undefined ? {} : { maxToolCalls: limits.maxToolCalls }), ...window },
      now,
      log,
      ...(options.nonce === undefined ? {} : { nonce: options.nonce }),
      ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
      filesRead: () => pages.list(),
      ...(options.followUp === undefined
        ? {}
        : { followUp: { mode: options.followUp, pages, session: () => llm.started } }),
    };
  }

  private logPart(log: PartLog, slot: ReviewerSlot): void {
    log.info("part ended", {
      status: slot.part.status,
      reason: slot.part.reason,
      findings: slot.part.findings.length,
      steps: slot.part.steps,
      tool_calls: slot.part.toolCalls,
      not_reviewed: slot.notReviewed.length,
    });

    for (const file of slot.notReviewed) log.warn("file not reviewed", { file: file.path, reason: file.reason });
  }

  private job(group: DiffGroup, index: number, limit: number): ReviewerJob {
    const shown = cut(group.patch, limit);

    if (!shown.cut) return { number: index + 1, group };

    const paths = this.paths(group);
    const path = paths.length === 1 ? paths[0] : undefined;

    if (path === undefined) {
      throw new Error(`a group of ${paths.length} files has a diff longer than the input limit of ${limit} characters`);
    }

    const partCut: PartCut = { path, limit, ...unreadDiff(group.patch, shown.text.length) };

    return { number: index + 1, group, cut: partCut };
  }

  private diffPart(job: ReviewerJob, count: number): DiffPart {
    const noted = count > 1 || job.cut !== undefined;

    return {
      patch: job.group.patch,
      ...(noted ? { part: { number: job.number, count, ...(job.cut === undefined ? {} : { cut: job.cut }) } } : {}),
    };
  }

  private request(base: ReviewerStageRequest["base"], job: ReviewerJob, count: number): ReviewerRequest {
    return { ...base, ...this.diffPart(job, count) };
  }

  private paths(group: DiffGroup): string[] {
    return [...new Set(group.files.map((file) => file.path))];
  }

  private partLog(options: ReviewerStageOptions, count: number, job: ReviewerJob): PartLog {
    return new PartLog(options.log, job.number, count);
  }

  private async reviewOne(
    request: ReviewerStageRequest,
    options: ReviewerStageOptions,
    window: Deadlines,
    count: number,
    job: ReviewerJob,
    task: PoolTask,
  ): Promise<SessionSlot> {
    const { limits } = options;
    const log = this.partLog(options, count, job);
    const pages = new ReadPages(options.followUp);
    const recorder = new RecordingLlm(options.llm, (result) => pages.record(result));
    const { group } = job;

    log.info("reviewing part", {
      of: count,
      files: this.paths(group).length,
      chars: group.chars,
      fit: group.fit,
    });

    let run: ReviewerRun;

    try {
      run = await this.harness.review(
        this.request(request.base, job, count),
        this.sessionOptions(options, window, recorder, log, pages),
      );
    } catch (error) {
      const toolCalls = Math.min(recorder.started?.toolCalls ?? 0, limits.maxToolCalls ?? Number.POSITIVE_INFINITY);

      return { slot: this.failed(options, count, job, error, toolCalls), compactions: 0 };
    } finally {
      task.usage.add(recorder.started?.usage.calls ?? []);
    }

    const slot = this.ran(job, run, pages);

    this.logPart(log, slot);

    return { slot, compactions: run.compactions };
  }

  private ran(job: ReviewerJob, run: PartRun, pages: ReadPages): ReviewerSlot {
    const counts = { findings: run.findings, toolCalls: run.toolCalls, steps: run.steps };

    if (!run.completed) {
      return this.slot(job, counts, {
        status: "failed",
        reason: run.error ?? "no structured result",
        notReviewed: "failed",
        partialReason: run.partialReason ?? "model_error",
        error: run.error,
        completed: false,
      });
    }

    const { partialReason } = run;

    if (partialReason !== undefined && ReviewerPool.STOPPED_EARLY.has(partialReason)) {
      return this.slot(job, counts, {
        status: "partial",
        reason: partialReason,
        notReviewed: partialReason as NotReviewedReason,
        partialReason,
        completed: true,
      });
    }

    const unread = this.unread(job, pages);

    if (partialReason === undefined && unread === undefined) {
      return this.slot(job, counts, {
        status: "reviewed",
        reason: undefined,
        partialReason: undefined,
        completed: true,
      });
    }

    return this.slot(job, counts, {
      status: "partial",
      reason: partialReason ?? "diff_unread",
      unread,
      partialReason,
      completed: true,
    });
  }

  private unread(job: ReviewerJob, pages: ReadPages): string | undefined {
    const { cut: partCut } = job;

    if (partCut === undefined) return undefined;

    if (partCut.removedLines) return partCut.path;

    if (partCut.lines === undefined) return undefined;

    return pages.covers(partCut.path, partCut.lines) ? undefined : partCut.path;
  }

  private slot(
    job: ReviewerJob,
    counts: Pick<ReviewPart, "findings" | "toolCalls" | "steps">,
    outcome: SlotOutcome,
  ): ReviewerSlot {
    const { group } = job;
    const files = this.paths(group);
    const every = outcome.notReviewed;

    const notReviewed: NotReviewedFile[] =
      every !== undefined
        ? files.map((path) => ({ path, part: job.number, reason: every }))
        : outcome.unread === undefined
          ? []
          : [{ path: outcome.unread, part: job.number, reason: "diff_unread" }];

    return {
      part: {
        number: job.number,
        files,
        fit: group.fit,
        status: outcome.status,
        ...(outcome.reason === undefined ? {} : { reason: outcome.reason }),
        ...(job.cut === undefined ? {} : { diffCutAt: job.cut.limit }),
        ...counts,
      },
      notReviewed,
      partialReason: outcome.partialReason,
      error: outcome.error,
      completed: outcome.completed,
    };
  }

  private failed(
    options: ReviewerStageOptions,
    count: number,
    job: ReviewerJob,
    error: unknown,
    toolCalls = 0,
  ): ReviewerSlot {
    const message = errorMessage(error);
    const log = this.partLog(options, count, job);

    log.warn("reviewer session failed", { error: message });

    const slot = this.slot(
      job,
      { findings: [], toolCalls, steps: 0 },
      {
        status: "failed",
        reason: message,
        notReviewed: "failed",
        partialReason: "model_error",
        error: message,
        completed: false,
      },
    );

    for (const file of slot.notReviewed) log.warn("file not reviewed", { file: file.path, reason: file.reason });

    return slot;
  }

  private skipped(options: ReviewerStageOptions, count: number, job: ReviewerJob, why: PoolSkip): ReviewerSlot {
    const log = this.partLog(options, count, job);

    const [partialReason, reason]: [PartialReason, string] =
      why.kind === "deadline"
        ? ["time_budget", "the reviewer time budget was used up before this part"]
        : ["model_error", `the reviewer stopped before this part: ${errorMessage(why.error)}`];

    log.warn("part not started", { reason: partialReason });

    const slot = this.slot(
      job,
      { findings: [], toolCalls: 0, steps: 0 },
      { status: "not_started", reason, notReviewed: "not_started", partialReason, error: reason, completed: false },
    );

    for (const file of slot.notReviewed) log.warn("file not reviewed", { file: file.path, reason: file.reason });

    return slot;
  }

  private checkLimits(limits: ReviewerStageLimits): void {
    const checked = reviewerLimitsSchema.safeParse({
      max_tool_calls: limits.maxToolCalls,
      max_duration_minutes: limits.durationMinutes,
      max_reviewer_parallel: limits.parallel,
    });

    if (!checked.success) throw new RangeError(`reviewer limits out of range: ${checked.error.message}`);

    if (!Number.isFinite(limits.start))
      throw new RangeError(`the start of the reviewer flow step is no time: ${limits.start}`);
  }
}
