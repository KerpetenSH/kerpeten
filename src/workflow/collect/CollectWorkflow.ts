import { flow, Workflow, WorkflowBase } from "@kerpetensh/harness-kit";
import { CollectStep } from "./step/CollectStep.ts";
import type { CollectResult, CollectRunInput } from "./types/collect.ts";

@Workflow({
  name: "collect-merge-requests",
  description:
    "Asks the backend which merge requests of the project still need a closing record, reads from the platform what became of the findings of each one that ended, and sends the record.",
})
export class CollectWorkflow extends WorkflowBase<CollectRunInput, CollectRunInput, CollectResult> {
  protected override define() {
    return flow<CollectRunInput, CollectResult>()
      .step(CollectStep)
      .finish(({ collected }) => ({ collected }));
  }
}
