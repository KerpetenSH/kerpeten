import type { HarnessOptions, LlmAdapter } from "@kerpetensh/harness-kit";
import type { Model, Usage } from "../../api/types/api.generated.ts";
import type { ModelConfig } from "../../capability/config/types/config.ts";

export type PromptRole = "reviewer" | "judge" | "guide";

export interface PromptVariables {
  readonly comment_language: string;
}

export type RunProvider = Model["provider"] | "chatgpt";

/** The backend's usage record knows the reviewer and the judge; the guide's usage is only in the output. */
export type UsageEntry = Readonly<
  Omit<Usage, "provider" | "role"> & { readonly provider: RunProvider; readonly role: Usage["role"] | "guide" }
>;

export type ProviderLlm = LlmAdapter & {
  readonly provider: RunProvider;
};

export interface ContextWindowQuery {
  readonly role: PromptRole;
  readonly model: ModelConfig;
  readonly llm: ProviderLlm;
}

export interface Deadlines {
  readonly stepDeadline: number;
  readonly finalizeDeadline: number;
}

export interface RoleHarnessOptions extends HarnessOptions {
  readonly llm: ProviderLlm;
  readonly nonce?: string;
}
