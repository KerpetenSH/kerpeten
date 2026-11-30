import { Inject, Service } from "@asenajs/ioc";
import { contextSpec, HarnessPool, type PartialReason, type PoolSkip, type PoolTask } from "@kerpetensh/harness-kit";
import { reviewerLimitsSchema } from "../../capability/config/schemas/config-schema.ts";
import { cut, errorMessage } from "../../text/text-utils.ts";
import { deadlines, usageEntry } from "../harnesses-utils.ts";
import { RecordingLlm } from "../judge/RecordingLlm.ts";
import type { Deadlines } from "../types/harnesses.ts";
import { DiffCuts } from "./DiffCuts.ts";
import { PartLog } from "./PartLog.ts";
import { ReadPages } from "./ReadPages.ts";
import { ReviewerContext } from "./ReviewerContext.ts";
import { ReviewerHarness } from "./ReviewerHarness.ts";
import type {
  NotReviewedFile,
  NotReviewedReason,
  PartCut,
  ReviewerJob,
  ReviewerRequest,
  ReviewerRun,
  ReviewerSlot,
  ReviewerStage,
  ReviewerStageLimits,
  ReviewerStageOptions,
  ReviewerStageRequest,
  ReviewPart,
  SlotOutcome,
} from "./types/review.ts";

/**
 * Reviews every group of a diff in a reviewer session of its own, in the kit's `HarnessPool`: at most `parallel`
 * sessions at a time. The sessions share one time window, counted from the start of the review, so the duration limit
 * holds for the whole flow step; the tool call limit holds for each session. Every session gets the same request but
 * the diff, which is that of its group alone, and a part note when the review has more than one part or the diff of
 * its group is cut at the input limit. A review of one group whose diff fits sends the request of the whole diff.
 *
 * A session that fails, throws, stops at the time limit or at a model error, or does not start because the time was up
 * or the model provider stopped lists the files of its group as not reviewed, and the other sessions go on; the
 * findings of every session that gave them are kept. A session whose one file has a diff longer than the input limit
 * is told which lines of the file hold the rest of its changes; when it did not read all of them whole with
 * `read_file`, or the cut part removes lines, which no tool shows, that file is not reviewed. A run component that
 * cannot be built stops the pool, which throws the build's error. The parts keep the order of the groups. The pool and
 * its harness keep no state of a flow step.
 */
@Service("kerpeten:reviewer-pool")
export class ReviewerPool {
  private static readonly STOPPED_EARLY: ReadonlySet<PartialReason> = new Set(["time_budget", "model_error"]);

  @Inject(ReviewerHarness)
  private readonly harness!: ReviewerHarness;

  public async review(request: ReviewerStageRequest, options: ReviewerStageOptions): Promise<ReviewerStage> {
    ReviewerPool.checkLimits(options.limits);

    if (request.groups.length === 0) throw new Error("the reviewer flow step got no group to review");

    const { limits, llm, log, now } = options;
    const window = deadlines(limits.start, limits.durationMinutes);
    const jobs = request.groups.map((review, index) => ReviewerPool.job(review, index));

    log.info("reviewer stage started", {
      parts: jobs.length,
      code: jobs.filter((job) => job.review.kind === "code").length,
      tests: jobs.filter((job) => job.review.kind === "tests").length,
      parallel: Math.min(limits.parallel, jobs.length),
    });

    const pool = new HarnessPool<ReviewerJob, ReviewerSlot>(
      {
        run: (job, task) => this.reviewOne(request, options, window, jobs.length, job, task),
        failed: (job, error) => ReviewerPool.failed(options, jobs.length, job, error),
        skipped: (job, why) => ReviewerPool.skipped(options, jobs.length, job, why),
      },
      {
        parallel: limits.parallel,
        deadline: window.stepDeadline,
        now,
        ...(options.stop === undefined ? {} : { stop: options.stop }),
      },
    );

    const { results: slots, usage } = await pool.run(jobs);
    const totals = usage.totals;
    const completed = slots.some((slot) => slot.completed);
    const parts = slots.map((slot) => slot.part);

    return {
      completed,
      findings: parts.flatMap((part) => part.findings),
      partialReason: slots.find((slot) => slot.partialReason !== undefined)?.partialReason,
      error: completed ? undefined : slots.find((slot) => slot.error !== undefined)?.error,
      usage: usageEntry("reviewer", llm.provider, llm.model, totals),
      unknownUsageCalls: totals.unknownCounts,
      toolCalls: parts.reduce((total, part) => total + part.toolCalls, 0),
      steps: parts.reduce((total, part) => total + part.steps, 0),
      promptVersion: request.base.promptVersion,
      parts,
      notReviewed: slots.flatMap((slot) => slot.notReviewed),
    };
  }

  /**
   * The session of group `review`, the `index`th from 0: with the cut of its diff when the diff is longer than the
   * reviewer's input limit, as the context cuts it.
   */
  private static job(review: ReviewerJob["review"], index: number): ReviewerJob {
    const limit = contextSpec(ReviewerContext).MAX_PATCH_CHARS;
    const { patch } = review.group;
    const shown = cut(patch, limit);

    if (!shown.cut) return { number: index + 1, review };

    const paths = ReviewerPool.paths(review);
    const path = paths.length === 1 ? paths[0] : undefined;

    if (path === undefined) {
      throw new Error(`a group of ${paths.length} files has a diff longer than the input limit of ${limit} characters`);
    }

    const partCut: PartCut = { path, limit, ...DiffCuts.unread(patch, shown.text.length) };

    return { number: index + 1, review, cut: partCut };
  }

  /** The request of session `job` of `count`: the diff of its group, and the part note when there is one to give. */
  private static request(base: ReviewerStageRequest["base"], job: ReviewerJob, count: number): ReviewerRequest {
    const noted = count > 1 || job.cut !== undefined;

    return {
      ...base,
      patch: job.review.group.patch,
      ...(noted ? { part: { number: job.number, count, ...(job.cut === undefined ? {} : { cut: job.cut }) } } : {}),
    };
  }

  private static paths(review: ReviewerJob["review"]): string[] {
    return [...new Set(review.group.files.map((file) => file.path))];
  }

  private static partLog(options: ReviewerStageOptions, count: number, job: ReviewerJob): PartLog {
    return new PartLog(options.log, job.number, count);
  }

  private async reviewOne(
    request: ReviewerStageRequest,
    options: ReviewerStageOptions,
    window: Deadlines,
    count: number,
    job: ReviewerJob,
    task: PoolTask,
  ): Promise<ReviewerSlot> {
    const { limits, now } = options;
    const log = ReviewerPool.partLog(options, count, job);
    const pages = new ReadPages();
    const recorder = new RecordingLlm(options.llm, (result) => pages.record(result));
    const { group, kind } = job.review;

    log.info("reviewing part", {
      of: count,
      kind,
      files: ReviewerPool.paths(job.review).length,
      chars: group.chars,
      fit: group.fit,
    });

    let run: ReviewerRun;

    try {
      run = await this.harness.review(ReviewerPool.request(request.base, job, count), {
        llm: recorder,
        limits: { ...(limits.maxToolCalls === undefined ? {} : { maxToolCalls: limits.maxToolCalls }), ...window },
        now,
        log,
        ...(options.nonce === undefined ? {} : { nonce: options.nonce }),
      });
    } catch (error) {
      const toolCalls = Math.min(recorder.started?.toolCalls ?? 0, limits.maxToolCalls ?? Number.POSITIVE_INFINITY);

      return ReviewerPool.failed(options, count, job, error, toolCalls);
    } finally {
      task.usage.add(recorder.started?.usage.calls ?? []);
    }

    const slot = ReviewerPool.ran(job, run, pages);

    log.info("part ended", {
      status: slot.part.status,
      reason: slot.part.reason,
      findings: slot.part.findings.length,
      steps: run.steps,
      tool_calls: run.toolCalls,
      not_reviewed: slot.notReviewed.length,
    });

    for (const file of slot.notReviewed) log.warn("file not reviewed", { file: file.path, reason: file.reason });

    return slot;
  }

  /** The slot of session `job` whose harness gave `run`, in which it read the pages `pages` with `read_file`. */
  private static ran(job: ReviewerJob, run: ReviewerRun, pages: ReadPages): ReviewerSlot {
    const counts = { findings: run.findings, toolCalls: run.toolCalls, steps: run.steps };

    if (!run.completed) {
      return ReviewerPool.slot(job, counts, {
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
      return ReviewerPool.slot(job, counts, {
        status: "partial",
        reason: partialReason,
        notReviewed: partialReason as NotReviewedReason,
        partialReason,
        completed: true,
      });
    }

    const unread = ReviewerPool.unread(job, pages);

    if (partialReason === undefined && unread === undefined) {
      return ReviewerPool.slot(job, counts, {
        status: "reviewed",
        reason: undefined,
        partialReason: undefined,
        completed: true,
      });
    }

    return ReviewerPool.slot(job, counts, {
      status: "partial",
      reason: partialReason ?? "diff_unread",
      unread,
      partialReason,
      completed: true,
    });
  }

  /** The file of job `job` whose cut diff the session did not read whole, or `undefined` when there is none. */
  private static unread(job: ReviewerJob, pages: ReadPages): string | undefined {
    const { cut: partCut } = job;

    if (partCut === undefined) return undefined;

    if (partCut.removedLines) return partCut.path;

    if (partCut.lines === undefined) return undefined;

    return pages.covers(partCut.path, partCut.lines) ? undefined : partCut.path;
  }

  private static slot(
    job: ReviewerJob,
    counts: Pick<ReviewPart, "findings" | "toolCalls" | "steps">,
    outcome: SlotOutcome,
  ): ReviewerSlot {
    const { group, kind } = job.review;
    const files = ReviewerPool.paths(job.review);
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
        kind,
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

  private static failed(
    options: ReviewerStageOptions,
    count: number,
    job: ReviewerJob,
    error: unknown,
    toolCalls = 0,
  ): ReviewerSlot {
    const message = errorMessage(error);
    const log = ReviewerPool.partLog(options, count, job);

    log.warn("reviewer session failed", { error: message });

    const slot = ReviewerPool.slot(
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

  private static skipped(options: ReviewerStageOptions, count: number, job: ReviewerJob, why: PoolSkip): ReviewerSlot {
    const log = ReviewerPool.partLog(options, count, job);

    const [partialReason, reason]: [PartialReason, string] =
      why.kind === "deadline"
        ? ["time_budget", "the reviewer time budget was used up before this part"]
        : ["model_error", `the reviewer stopped before this part: ${errorMessage(why.error)}`];

    log.warn("part not started", { reason: partialReason });

    const slot = ReviewerPool.slot(
      job,
      { findings: [], toolCalls: 0, steps: 0 },
      { status: "not_started", reason, notReviewed: "not_started", partialReason, error: reason, completed: false },
    );

    for (const file of slot.notReviewed) log.warn("file not reviewed", { file: file.path, reason: file.reason });

    return slot;
  }

  private static checkLimits(limits: ReviewerStageLimits): void {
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
