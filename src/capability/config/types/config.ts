import type { z } from "zod";
import type { configSchema } from "../schemas/config-schema.ts";

type DeepReadonly<T> = T extends readonly (infer Item)[]
  ? readonly DeepReadonly<Item>[]
  : T extends object
    ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> }
    : T;

export type KerpetenConfig = DeepReadonly<z.infer<typeof configSchema>>;

export type ReviewerModelConfig = KerpetenConfig["models"]["reviewer"];

export type ReviewerProfile = NonNullable<ReviewerModelConfig["profile"]>;

export type ModelConfig = KerpetenConfig["models"]["judge"];

export type KeyModelConfig = Exclude<ModelConfig, { readonly provider: "chatgpt" }>;

export type McpServerConfig = KerpetenConfig["mcp"][number];

/** An entry of `extra_reviews`; `prompt` is the text of the user, never changed. */
export interface ExtraReview {
  readonly name: string;
  readonly prompt: string;
}

export type ChatGptModelConfig = Extract<ModelConfig, { readonly provider: "chatgpt" }>;

export type ConfigResult =
  | { readonly ok: true; readonly config: KerpetenConfig; readonly hash: string }
  | { readonly ok: false; readonly errors: readonly string[]; readonly platform?: ConfiguredPlatform };

export type ConfigData =
  | { readonly ok: true; readonly data: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly errors: readonly string[] };

/** The configuration of a file with its text, both from one read; `text` is missing when the file cannot be read. */
export interface LoadedConfig {
  readonly config: ConfigResult;
  readonly text?: string;
}

export type ConfiguredPlatform = NonNullable<KerpetenConfig["platform"]>;
