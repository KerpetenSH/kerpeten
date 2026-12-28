import { Inject, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { PlatformChoice } from "../../../capability/platform/PlatformChoice.ts";
import { PlatformError } from "../../../capability/platform/PlatformError.ts";
import { platformWords } from "../../../capability/platform/platform-utils.ts";
import type {
  GeneralCommentWrite,
  PlatformLineComment,
  PlatformWriter,
} from "../../../capability/platform/types/platform.ts";
import { Telemetry } from "../../../capability/telemetry/Telemetry.ts";
import { CommentPlanner } from "../../../layer/comment/CommentPlanner.ts";
import { readCommentMarker } from "../../../layer/comment/comment-utils.ts";
import { GuideTexts } from "../../../layer/comment/GuideTexts.ts";
import type { CommentPlan, LineComment, WrittenComment } from "../../../layer/comment/types/comment.ts";
import type { Logger } from "../../../log/Logger.ts";
import { terminalLine } from "../../../text/text-utils.ts";
import {
  configNotice,
  guideComments,
  isOwnComment,
  judgedNothing,
  reviewedCommits,
  summaryComments,
} from "../review-utils.ts";
import type { CommentWrite, CommentWriteNeeds, ReviewedMergeRequest } from "../types/review-workflow.ts";

@Service()
export class CommentWriteStep {
  @Inject(CommentPlanner)
  private readonly planner!: CommentPlanner;

  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

  @Use(PlatformChoice)
  private readonly platforms!: PlatformChoice;

  private readonly guideTexts = new GuideTexts();

  private lineComment(comment: LineComment): PlatformLineComment {
    const { file, startLine, endLine, body } = comment;
    const marker = readCommentMarker(body);

    if (marker === undefined) throw new Error(`the line comment on ${this.place(comment)} has no marker`);

    return { file, startLine, endLine, body, marker: marker.line() };
  }

  private place(comment: LineComment): string {
    return this.lines(comment.file, comment.startLine, comment.endLine);
  }

  private lines(file: string, startLine: number, endLine: number): string {
    return `${terminalLine(file)}:${startLine === endLine ? startLine : `${startLine}-${endLine}`}`;
  }

  /**
   * `meant` says for each finding whether the plan was to write it, `listed` is the plan the summary was written from
   * and `final` the plan after it.
   */
  private leftOut(planned: CommentPlan, meant: readonly boolean[], listed: CommentPlan, final: CommentPlan) {
    return final.findings.flatMap((finding, index) => {
      const written = "comment_ref" in finding && finding.comment_ref !== undefined;

      if (written || meant[index] !== true || listed.findings[index]?.action !== "summary") return [];

      const refused = planned.findings[index]?.action === "inline";

      return [
        {
          place: this.lines(finding.file, finding.start_line, finding.end_line),
          error: refused
            ? "not written: the platform refused a comment on its lines, and the summary comment is too long to hold it"
            : "not written: the summary comment is too long to hold it",
        },
      ];
    });
  }

  private unjudged(count: number): string {
    return count === 1
      ? "the judge could not judge the 1 finding; the output shows it with its judge_error"
      : `the judge could not judge any of the ${count} findings; the output shows them with their judge_error`;
  }

  public async execute(state: CommentWriteNeeds) {
    const { commentPlan, mergeRequest, written, log } = state;

    if (state.dryRun || mergeRequest === undefined || written === undefined) return { commentWrite: undefined };

    if (commentPlan === undefined) {
      const stopped = state.plan?.adapter.failure !== undefined;

      return !stopped && judgedNothing(state.findings)
        ? this.nothingWritten(log, this.unjudged(state.findings.length))
        : { commentWrite: undefined };
    }

    return this.telemetry.span("review.comments", {}, async () => {
      const done = await this.write(state, commentPlan, mergeRequest, written);
      const { failures } = done.commentWrite;

      this.telemetry.describe({
        "kerpeten.comments.failed": failures.length,
        ...(failures.length === 0 ? {} : { "error.type": "comments_not_written" }),
      });

      return done;
    });
  }

  private async write(
    state: CommentWriteNeeds,
    commentPlan: CommentPlan,
    mergeRequest: ReviewedMergeRequest,
    written: readonly WrittenComment[],
  ) {
    const { change, review, judged, log } = state;
    const writer = await this.platforms.writer();
    const { number } = mergeRequest;
    const partialReason = review.partialReason ?? judged?.partialReason;
    const notice = configNotice(state.configSource);

    const basis = {
      headSha: change.headSha,
      reviewed: reviewedCommits(state.reviewed),
      maxSummaryComments: state.config.limits.max_summary_comments,
      ...(partialReason === undefined ? {} : { partialReason }),
      ...(review.notReviewed.length === 0 ? {} : { notReviewed: review.notReviewed.length }),
      ...(notice === undefined ? {} : { config: notice }),
    };

    const moved = await this.moved(mergeRequest, change.headSha);

    if (moved !== undefined) {
      const failed = commentPlan.lineComments.map(() => ({ kind: "failed" as const }));
      const none = this.planner.afterLineComments({ plan: commentPlan, results: failed, ...basis });

      return this.nothingWritten(log, moved, this.planner.afterSummary(none, undefined));
    }

    const failures: string[] = [];
    const planned = commentPlan.lineComments;

    const lines = await writer.writeLineComments(
      number,
      change.headSha,
      planned.map((comment) => this.lineComment(comment)),
      isOwnComment,
    );

    for (const [index, outcome] of lines.outcomes.entries()) {
      const comment = planned[index];
      const place = comment === undefined ? "?" : this.place(comment);

      if (outcome.kind === "refused") {
        log.warn("line comment refused, its finding goes to the summary", { place, reason: outcome.reason });
      }

      if (outcome.kind === "failed") {
        log.error("line comment failed, its finding is stored", { place, error: outcome.message });
        failures.push(`line comment on ${place}: ${terminalLine(outcome.message)}`);
      }
    }

    for (const problem of lines.problems) log.warn("line comments written", { problem });

    const afterLines = this.planner.afterLineComments({ plan: commentPlan, results: lines.outcomes, ...basis });

    const summaries = summaryComments(written).map((comment) => comment.ref);
    const summary = await this.writeGeneral(writer, number, afterLines.summary.body, summaries, "summary", log);
    const summaryRef = summary.kind === "written" ? summary.ref : undefined;

    if (summary.kind !== "written") {
      const error = summary.kind === "failed" ? summary.message : summary.reason;

      log.error("summary comment failed, its findings are stored", { error });
      failures.push(`summary comment: ${terminalLine(error)}`);
    }

    if (summaries.length > 1) {
      log.warn("more than one summary comment is on the merge request", {
        updated: summaryRef,
        all: summaries.join(","),
      });
    }

    if (summaryRef !== undefined && afterLines.summary.omitted > 0) {
      log.warn("summary comment does not show every finding, the ones left out are stored", {
        omitted: afterLines.summary.omitted,
      });
    }

    const plan = this.planner.afterSummary(afterLines, summaryRef);
    const meant = this.planner.writes(commentPlan);

    for (const left of summaryRef === undefined ? [] : this.leftOut(commentPlan, meant, afterLines, plan)) {
      log.error("finding is written nowhere, it is stored", left);
      failures.push(`finding on ${left.place}: ${left.error}`);
    }

    const guideRef = state.guide?.kind === "guide" ? await this.writeGuide(writer, state, failures) : undefined;

    log.info("comments written", {
      line_comments: plan.lineComments.length,
      refused: lines.outcomes.filter((outcome) => outcome.kind === "refused").length,
      failed: lines.outcomes.filter((outcome) => outcome.kind === "failed").length,
      summary: summary.kind !== "written" ? "failed" : summary.updated ? "updated" : "created",
      summary_ref: summaryRef,
      ...(guideRef === undefined ? {} : { guide_ref: guideRef }),
    });

    const commentWrite: CommentWrite = { plan, failures, ...(guideRef === undefined ? {} : { guideRef }) };

    return { commentWrite };
  }

  private nothingWritten(log: Logger, why: string, plan?: CommentPlan) {
    const error = `no comment was written: ${why}`;
    const commentWrite: CommentWrite = { plan, failures: [error] };

    log.error("no comment written", { error });

    return { commentWrite };
  }

  /** Why nothing may be written to the merge request now, or `undefined` when its last commit is still `headSha`. */
  private async moved(mergeRequest: ReviewedMergeRequest, headSha: string): Promise<string | undefined> {
    const { number } = mergeRequest;
    const { noun } = platformWords(mergeRequest.kind);

    try {
      const platform = await this.platforms.platform();
      const now = await platform.mergeRequest(number);

      return now.headSha === headSha
        ? undefined
        : `${noun} ${number} moved to commit ${now.headSha} during the review, which is of commit ${headSha}; run again to review the new commit`;
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;

      return `${noun} ${number} could not be read again before the write, so it is not known whether it is still at the reviewed commit: ${terminalLine(error.message)}`;
    }
  }

  /** Writes the guide comment after the review's own comments; a failure is one more line of `failures`. */
  private async writeGuide(
    writer: PlatformWriter,
    state: CommentWriteNeeds,
    failures: string[],
  ): Promise<string | undefined> {
    const { guide, written, mergeRequest, log } = state;

    if (guide?.kind !== "guide" || mergeRequest === undefined) return undefined;

    const comment = this.guideTexts.comment(guide.guide);

    if (comment.omittedStops > 0) {
      log.warn("guide comment does not show every stop, the output lists them", { omitted: comment.omittedStops });
    }

    const guides = guideComments(written ?? []).map((existing) => existing.ref);
    const result = await this.writeGeneral(writer, mergeRequest.number, comment.body, guides, "guide", log);

    if (guides.length > 1) log.warn("more than one guide comment is on the merge request", { all: guides.join(",") });

    if (result.kind === "written") return result.ref;

    const error = result.kind === "failed" ? result.message : result.reason;

    log.error("guide comment failed", { error });
    failures.push(`guide comment: ${terminalLine(error)}`);

    return undefined;
  }

  private async writeGeneral(
    writer: PlatformWriter,
    number: number,
    body: string,
    existing: readonly string[],
    what: "summary" | "guide",
    log: Logger,
  ): Promise<GeneralCommentWrite> {
    for (const ref of existing) {
      const updated = await writer.writeGeneralComment(number, body, ref);

      if (updated.kind !== "refused") return updated;

      log.warn(`${what} comment cannot be updated by this account, another one is written`, {
        comment: ref,
        reason: updated.reason,
      });
    }

    return writer.writeGeneralComment(number, body);
  }
}
