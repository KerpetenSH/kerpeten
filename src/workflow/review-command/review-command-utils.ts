import { ExitCode, flow } from "@kerpetensh/harness-kit";
import { terminalLine } from "../../text/text-utils.ts";
import { ReviewTargetWorkflow } from "../review/ReviewTargetWorkflow.ts";
import { ReviewWorkflow } from "../review/ReviewWorkflow.ts";
import { planFailureMessage } from "../workflow-utils.ts";
import { ReviewConfigStep } from "./step/ReviewConfigStep.ts";
import { ReviewFlagStep } from "./step/ReviewFlagStep.ts";
import { ReviewOutcomeStep } from "./step/ReviewOutcomeStep.ts";
import { ReviewPrintStep } from "./step/ReviewPrintStep.ts";
import { ReviewSetupStep } from "./step/ReviewSetupStep.ts";
import type { ReviewFlags } from "./types/review-command.ts";

export function reviewCommandFlow() {
  return flow<ReviewFlags, number>()
    .step(ReviewFlagStep)
    .step(ReviewSetupStep)
    .step(ReviewTargetWorkflow)
    .step(ReviewConfigStep)
    .step(ReviewWorkflow)
    .step(ReviewOutcomeStep)
    .step(ReviewPrintStep)
    .finish((state) => ((state.unwritten?.length ?? 0) > 0 ? ExitCode.FAILED : ExitCode.OK));
}

export function planStopMessage(failure: Error): string {
  return `the review stopped and gave no result: ${terminalLine(planFailureMessage(failure))}`;
}
