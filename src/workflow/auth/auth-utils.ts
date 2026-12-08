import { flow } from "@kerpetensh/harness-kit";
import { AuthStep } from "./step/AuthStep.ts";
import type { AuthInput } from "./types/auth.ts";

export function authFlow() {
  return flow<AuthInput, number>()
    .step(AuthStep)
    .finish((state) => state.code);
}
