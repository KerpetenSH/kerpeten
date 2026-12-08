import { FlowWorkflowBase, Workflow } from "@kerpetensh/harness-kit";
import { reviewTargetFlow } from "./review-utils.ts";

/** A wrong input throws `ReviewInputError`. */
@Workflow({
  name: "review-target",
  description:
    "Reads the merge request of the review when it is of one, and finds the commit of the branch the change goes into and the commit the change left it at.",
  flow: reviewTargetFlow(),
})
export class ReviewTargetWorkflow extends FlowWorkflowBase<ReturnType<typeof reviewTargetFlow>> {}
