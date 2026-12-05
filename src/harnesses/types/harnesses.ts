import type { HarnessOptions, LlmAdapter } from "@kerpetensh/harness-kit";
import type { Model, Usage } from "../../api/types/api.generated.ts";

export type PromptRole = "reviewer" | "judge";

export interface PromptVariables {
  readonly comment_language: string;
}

export type RunProvider = Model["provider"] | "chatgpt";

export type UsageEntry = Readonly<Omit<Usage, "provider"> & { readonly provider: RunProvider }>;

/**
 * `contextWindow` asks the provider for the size of the model's context window in tokens, and gives `undefined` when
 * the provider does not say it. A client without it knows no size.
 */
export type ProviderLlm = LlmAdapter & {
  readonly provider: RunProvider;
  readonly contextWindow?: (signal: AbortSignal) => Promise<number | undefined>;
};

export interface Deadlines {
  readonly stepDeadline: number;
  readonly finalizeDeadline: number;
}

export interface RoleHarnessOptions extends HarnessOptions {
  readonly llm: ProviderLlm;
  readonly nonce?: string;
}
