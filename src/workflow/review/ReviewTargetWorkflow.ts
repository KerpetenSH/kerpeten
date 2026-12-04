import { type After, Workflow, WorkflowBase } from "@kerpetensh/harness-kit";
import { MergeRequestStep } from "./step/MergeRequestStep.ts";
import { ReviewTargetStep } from "./step/ReviewTargetStep.ts";
import type { ReviewTargetInput, ReviewTargetResult } from "./types/review-workflow.ts";

/**
 * Finds what a review is measured against, before its configuration is chosen: reads the merge request when the
 * review is of one, and finds the commit of the branch the change goes into, from which the configuration of the
 * review is then read. A wrong input, such as a HEAD that is not the merge request's last commit, throws
 * `ReviewInputError`.
 */
@Workflow({
  name: "review-target",
  description:
    "Reads the merge request of the review when it is of one, and finds the commit of the branch the change goes into and the commit the change left it at.",
  steps: [MergeRequestStep, ReviewTargetStep],
})
export class ReviewTargetWorkflow extends WorkflowBase<
  ReviewTargetInput,
  After<typeof ReviewTargetStep>,
  ReviewTargetResult
> {
  protected finish(state: After<typeof ReviewTargetStep>): ReviewTargetResult {
    return { target: { mergeRequest: state.mergeRequest, ...state.target } };
  }
}
