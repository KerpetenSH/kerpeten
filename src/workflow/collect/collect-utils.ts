import { flow } from "@kerpetensh/harness-kit";
import { CollectWorkflow } from "./CollectWorkflow.ts";
import { CollectPrintStep } from "./step/CollectPrintStep.ts";
import { CollectSetupStep } from "./step/CollectSetupStep.ts";
import type { CollectInput } from "./types/collect.ts";

export function collectCommandFlow() {
  return flow<CollectInput, number>()
    .step(CollectSetupStep)
    .step(CollectWorkflow)
    .step(CollectPrintStep)
    .finish((state) => state.code);
}
