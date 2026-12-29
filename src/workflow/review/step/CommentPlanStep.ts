import { Inject, Service } from "@asenajs/ioc";
import { CommentableLines } from "../../../layer/comment/CommentableLines.ts";
import { CommentPlanner } from "../../../layer/comment/CommentPlanner.ts";
import { configNotice, judgedNothing, reviewedCommits } from "../review-utils.ts";
import type { CommentPlanNeeds } from "../types/review-workflow.ts";

@Service()
export class CommentPlanStep {
  @Inject(CommentPlanner)
  private readonly planner!: CommentPlanner;

  public execute(state: CommentPlanNeeds) {
    const { written, change, config, review, judged, log } = state;

    const stopped = state.plan?.adapter.failure !== undefined;

    if (written === undefined || !review.completed || stopped) return { commentPlan: undefined };

    if (!state.dryRun && judgedNothing(state.findings)) {
      log.warn("no comment plan: the judge could not judge any finding", { findings: state.findings.length });

      return { commentPlan: undefined };
    }

    const partialReason = review.partialReason ?? judged?.partialReason;
    const notice = configNotice(state.configSource);

    const commentPlan = this.planner.plan({
      findings: state.findings,
      known: state.known,
      ...(state.extras === undefined ? {} : { extras: state.extras.extraReviews }),
      lines: new CommentableLines(change.patch),
      written,
      headSha: change.headSha,
      reviewed: reviewedCommits(state.reviewed),
      maxInlineComments: config.limits.max_inline_comments,
      maxSummaryComments: config.limits.max_summary_comments,
      ...(partialReason === undefined ? {} : { partialReason }),
      ...(review.notReviewed.length === 0 ? {} : { notReviewed: review.notReviewed.length }),
      ...(notice === undefined ? {} : { config: notice }),
    });

    const cut = commentPlan.lineComments.filter((comment) => comment.cut).length;

    log.info("comment plan", { ...commentPlan.counts });

    if (cut > 0) log.warn("line comments cut to the comment limit", { comments: cut });

    if (commentPlan.summary.omitted > 0) {
      log.warn("summary comment does not show every finding", { omitted: commentPlan.summary.omitted });
    }

    return { commentPlan };
  }
}
