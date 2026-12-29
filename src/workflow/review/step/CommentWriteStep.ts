import { Inject, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { Telemetry } from "../../../capability/telemetry/Telemetry.ts";
import { CommentPublisher } from "../CommentPublisher.ts";
import { configNotice, guideComments, judgedNothing, reviewedCommits, summaryComments } from "../review-utils.ts";
import type { CommentWriteNeeds } from "../types/review-workflow.ts";

@Service()
export class CommentWriteStep {
  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

  @Use(CommentPublisher)
  private readonly publisher!: CommentPublisher;

  private unjudged(count: number): string {
    return count === 1
      ? "the judge could not judge the 1 finding; the output shows it with its judge_error"
      : `the judge could not judge any of the ${count} findings; the output shows them with their judge_error`;
  }

  public async execute(state: CommentWriteNeeds) {
    const { commentPlan, mergeRequest, written, change, review, judged, log } = state;

    if (state.dryRun || mergeRequest === undefined || written === undefined) return { commentWrite: undefined };

    if (commentPlan === undefined) {
      const stopped = state.plan?.adapter.failure !== undefined;

      return !stopped && judgedNothing(state.findings)
        ? { commentWrite: this.publisher.nothingWritten(log, this.unjudged(state.findings.length)) }
        : { commentWrite: undefined };
    }

    const partialReason = review.partialReason ?? judged?.partialReason;
    const notice = configNotice(state.configSource);

    return this.telemetry.span("review.comments", {}, async () => {
      const commentWrite = await this.publisher.publish({
        plan: commentPlan,
        basis: {
          headSha: change.headSha,
          reviewed: reviewedCommits(state.reviewed),
          maxSummaryComments: state.config.limits.max_summary_comments,
          ...(partialReason === undefined ? {} : { partialReason }),
          ...(review.notReviewed.length === 0 ? {} : { notReviewed: review.notReviewed.length }),
          ...(notice === undefined ? {} : { config: notice }),
        },
        mergeRequest,
        commit: change.headSha,
        summaries: summaryComments(written).map((comment) => comment.ref),
        guides: guideComments(written).map((comment) => comment.ref),
        guide: state.guide,
        log,
      });

      const { failures } = commentWrite;

      this.telemetry.describe({
        "kerpeten.comments.failed": failures.length,
        ...(failures.length === 0 ? {} : { "error.type": "comments_not_written" }),
      });

      return { commentWrite };
    });
  }
}
