import type { HarnessOptions, LlmAdapter } from "@kerpetensh/harness-kit";
import type { Model, Usage } from "../../api/types/api.generated.ts";

export type PromptRole = "reviewer" | "judge";

export interface PromptVariables {
  readonly comment_language: string;
}

/** One of the providers of the API, or `chatgpt`, which the API does not know. */
export type RunProvider = Model["provider"] | "chatgpt";

export type UsageEntry = Readonly<Omit<Usage, "provider"> & { readonly provider: RunProvider }>;

export type ProviderLlm = LlmAdapter & { readonly provider: RunProvider };

export interface Deadlines {
  readonly stepDeadline: number;
  readonly finalizeDeadline: number;
}

export interface RoleHarnessOptions extends HarnessOptions {
  readonly llm: ProviderLlm;
  readonly nonce?: string;
}
