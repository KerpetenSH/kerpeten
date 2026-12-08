import { ExitCode, flow } from "@kerpetensh/harness-kit";
import { SelfCheckStep } from "./step/SelfCheckStep.ts";

export function selfCheckFlow() {
  return flow<object, number>()
    .step(SelfCheckStep)
    .finish(() => ExitCode.OK);
}
