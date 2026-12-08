import { ExitCode, flow } from "@kerpetensh/harness-kit";
import { InitCheckStep } from "./step/InitCheckStep.ts";
import { InitQuestionStep } from "./step/InitQuestionStep.ts";
import { InitTargetStep } from "./step/InitTargetStep.ts";
import { InitWriteStep } from "./step/InitWriteStep.ts";

export function initFlow() {
  return flow<object, number>()
    .step(InitTargetStep)
    .step(InitQuestionStep)
    .step(InitWriteStep)
    .step(InitCheckStep)
    .finish(() => ExitCode.OK);
}
