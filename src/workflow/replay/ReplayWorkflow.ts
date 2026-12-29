import { flow, Workflow, WorkflowBase } from "@kerpetensh/harness-kit";
import { WrittenCommentStep } from "../review/step/WrittenCommentStep.ts";
import { ReplayPlanStep } from "./step/ReplayPlanStep.ts";
import { ReplayTargetStep } from "./step/ReplayTargetStep.ts";
import { ReplayWriteStep } from "./step/ReplayWriteStep.ts";
import type { ReplayResult, ReplayRunInput } from "./types/replay.ts";

/** A merge request that does not fit the run throws `ReviewInputError`, and nothing is written. */
@Workflow({
  name: "replay-run",
  description:
    "Plans the comments of a stored run for a merge request that contains the commit the run reviewed, writes them unless it is a dry run, and sends the replay to the backend as a run of its own.",
})
export class ReplayWorkflow extends WorkflowBase<ReplayRunInput, ReplayRunInput, ReplayResult> {
  protected override define() {
    return flow<ReplayRunInput, ReplayResult>()
      .step(ReplayTargetStep)
      .step(WrittenCommentStep)
      .step(ReplayPlanStep)
      .step(ReplayWriteStep)
      .finish(({ commentPlan, mergeRequest, write }) => ({ plan: write?.plan ?? commentPlan, mergeRequest, write }));
  }
}
