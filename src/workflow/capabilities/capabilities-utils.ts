import { ExitCode, flow } from "@kerpetensh/harness-kit";
import { CapabilityListStep } from "./step/CapabilityListStep.ts";

export function capabilitiesFlow() {
  return flow<object, number>()
    .step(CapabilityListStep)
    .finish(() => ExitCode.OK);
}
