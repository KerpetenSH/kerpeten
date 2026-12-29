import { flow } from "@kerpetensh/harness-kit";
import { CollectSetupStep } from "../collect/step/CollectSetupStep.ts";
import { ReviewTargetWorkflow } from "../review/ReviewTargetWorkflow.ts";
import { ReplayWorkflow } from "./ReplayWorkflow.ts";
import { ReplayPrintStep } from "./step/ReplayPrintStep.ts";
import { ReplayRunStep } from "./step/ReplayRunStep.ts";
import type { ReplayInput } from "./types/replay.ts";

export function replayCommandFlow() {
  return flow<ReplayInput, number>()
    .step(CollectSetupStep)
    .step(ReplayRunStep)
    .step(ReviewTargetWorkflow)
    .step(ReplayWorkflow)
    .step(ReplayPrintStep)
    .finish((state) => state.code);
}
