import type { Cli, HarnessApplication } from "@kerpetensh/harness-kit";
import type { AiSdkSettings, ProviderAdapter } from "@kerpetensh/harness-kit/ai-sdk";
import type { ChatGptEndpoints } from "../../capability/chatgpt/types/chatgpt.ts";
import type { TelemetryExporters } from "../../capability/telemetry/types/telemetry.ts";
import type { ProviderLlm } from "../../harnesses/types/harnesses.ts";
import type { Names } from "../Names.ts";

export type Env = Readonly<Record<string, string | undefined>>;

export type ModelClients = (settings: AiSdkSettings, adapter?: ProviderAdapter) => ProviderLlm;

export type Stdin = () => ReadableStream<Uint8Array>;

export interface Instances {
  readonly [Names.ENV]: Env;
  readonly [Names.CWD]: string;
  readonly [Names.NOW]: () => number;
  readonly [Names.CHATGPT_ENDPOINTS]: ChatGptEndpoints;
  readonly [Names.MODEL_CLIENTS]: ModelClients;
  readonly [Names.STDIN]: Stdin;
  readonly [Names.TELEMETRY_EXPORTERS]: TelemetryExporters;
}

export interface StartedApp {
  readonly app: HarnessApplication;
  readonly cli: Cli;
}
