import { flow } from "@kerpetensh/harness-kit";
import { SendRunStep } from "./step/SendRunStep.ts";
import type { SendRunInput } from "./types/send-run.ts";

export function sendRunFlow() {
  return flow<SendRunInput, number>()
    .step(SendRunStep)
    .finish((state) => state.code);
}
