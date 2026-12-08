import { Inject } from "@asenajs/ioc";
import { FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import { CommentableLines } from "../../../layer/comment/CommentableLines.ts";
import { CommentPlanner } from "../../../layer/comment/CommentPlanner.ts";
import { configNotice, judgedNothing, reviewedCommits } from "../review-utils.ts";
import type { CommentPlanNeeds } from "../types/review-workflow.ts";

@FlowStep({
  name: "comment-plan",
  description:
    "Plans the comments of a review of a merge request: the action of every finding and the texts of the line comments and the summary comment, without writing them; a review without a merge request, one whose reviewer gave no result, one the ChatGPT plan stopped and one that is to write although its judge could not judge any finding have no plan.",
})
export class CommentPlanStep extends FlowStepBase {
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
