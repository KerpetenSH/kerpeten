import type { HarnessOptions, LlmAdapter } from "@kerpetensh/harness-kit";
import type { Model, Usage } from "../../api/types/api.generated.ts";
import type { ModelConfig } from "../../capability/config/types/config.ts";

export type PromptRole = "reviewer" | "judge";

export interface PromptVariables {
  readonly comment_language: string;
}

export type RunProvider = Model["provider"] | "chatgpt";

export type UsageEntry = Readonly<Omit<Usage, "provider"> & { readonly provider: RunProvider }>;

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
