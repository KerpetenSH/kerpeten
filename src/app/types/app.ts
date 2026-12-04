import type { HarnessApplication } from "@kerpetensh/harness-kit";
import type { AiSdkSettings, ProviderAdapter } from "@kerpetensh/harness-kit/ai-sdk";
import type { ChatGptEndpoints } from "../../capability/chatgpt/types/chatgpt.ts";
import type { Cli } from "../../cli/Cli.ts";
import type { ProviderLlm } from "../../harnesses/types/harnesses.ts";
import type { Names } from "../Names.ts";

export type Env = Readonly<Record<string, string | undefined>>;

export type ModelClients = (settings: AiSdkSettings, adapter?: ProviderAdapter) => ProviderLlm;

export type Stdin = () => ReadableStream<Uint8Array>;

/** The type of every value the project registers by name in the container, by its entry in `Names`. */
export interface Instances {
  readonly [Names.ENV]: Env;
  readonly [Names.CWD]: string;
  readonly [Names.NOW]: () => number;
  readonly [Names.CHATGPT_ENDPOINTS]: ChatGptEndpoints;
  readonly [Names.MODEL_CLIENTS]: ModelClients;
  readonly [Names.STDIN]: Stdin;
}

export interface StartedApp {
  readonly app: HarnessApplication;
  readonly cli: Cli;
}
