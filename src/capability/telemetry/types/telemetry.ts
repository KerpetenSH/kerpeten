import type { Context, Span } from "@opentelemetry/api";
import type { ExportResult } from "@opentelemetry/core";
import type { LogRecordExporter } from "@opentelemetry/sdk-logs";
import type { PushMetricExporter } from "@opentelemetry/sdk-metrics";
import type { SpanExporter } from "@opentelemetry/sdk-trace";
import type { Telemetry as AiTelemetry } from "ai";

export type Signal = "traces" | "metrics" | "logs";

export type CaptureGroup = "prompts" | "tools" | "findings" | "paths";

export type Temporality = "delta" | "cumulative" | "lowmemory";

export type AttributeValue = string | number | boolean | readonly string[];

export type TelemetryAttributes = Readonly<Record<string, AttributeValue | undefined>>;

export interface SignalTarget {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}

/** A signal that is off has no target. `secrets` are the texts that no captured value may hold. */
export interface TelemetrySettings {
  readonly resource: Readonly<Record<string, string>>;
  readonly signals: Readonly<Partial<Record<Signal, SignalTarget>>>;
  readonly temporality: Temporality;
  readonly capture: ReadonlySet<CaptureGroup>;
  readonly secrets: readonly string[];
}

export interface SignalExporters {
  readonly traces: SpanExporter | undefined;
  readonly metrics: PushMetricExporter | undefined;
  readonly logs: LogRecordExporter | undefined;
}

export type TelemetryExporters = (settings: TelemetrySettings) => Promise<SignalExporters>;

export interface SignalFailure {
  readonly signal: Signal;
  readonly reason: string;
}

export interface BatchExporter<Batch> {
  export(batch: Batch, done: (result: ExportResult) => void): void;
  forceFlush?(): Promise<void>;
  shutdown(): Promise<void>;
}

export interface SignalPipeline {
  readonly signal: Signal;
  readonly exporter: { readonly failure: Error | undefined };
  readonly provider: { shutdown(): Promise<void> };
}

/**
 * `part` is there for a session of one part, `finding` for a session of one finding, both counted from 1;
 * `extraReview` is the name of the extra review a session works for.
 */
export interface AgentCall {
  readonly name: "reviewer" | "judge" | "guide" | "publication_audit" | "consolidator";
  readonly model: string;
  readonly promptVersion?: string;
  readonly extraReview?: string;
  readonly part?: number;
  readonly parts?: number;
  readonly files?: readonly string[];
  readonly finding?: number;
  readonly findings?: number;
}

/** What `agent` reads of the result of a run when the result has it. */
export interface AgentResult {
  readonly ok?: boolean;
  readonly kind?: string;
  readonly partialReason?: string | undefined;
  readonly toolCalls?: number;
  readonly steps?: number;
  readonly compactions?: number;
}

export interface ReportedFinding {
  readonly extra_review?: string;
  readonly category: string;
  readonly action: string;
  readonly priority?: string;
  readonly score?: number;
  readonly verdict?: string;
  readonly impact?: string;
  readonly trigger?: string;
  readonly origin?: string;
  readonly title: string;
  readonly body: string;
  readonly fix: string;
  readonly file: string;
  readonly start_line: number;
  readonly end_line: number;
}

/** `unknown` counts the calls whose usage the provider did not give, which the sums miss. */
export interface TokenCounts {
  input: number;
  output: number;
  unknown: number;
}

export interface ActiveAgent {
  readonly name: AgentCall["name"];
  readonly tokens: TokenCounts;
  readonly session?: ActiveAgent;
}

export interface ActiveSpan {
  readonly span: Span;
  readonly context: Context;
  readonly described: Map<string, AttributeValue>;
  readonly agent?: ActiveAgent;
  /** The finding or part a session of several is at; what it does belongs below this span. */
  assignment?: ActiveSpan | undefined;
}

export interface AssignmentSpan {
  readonly name: string;
  readonly attributes: TelemetryAttributes;
}

export interface OpenModelCall {
  readonly span: Span;
  readonly start: number;
  readonly parent: ActiveSpan;
  readonly tools: ReadonlySet<string>;
  readonly metric: TelemetryAttributes;
}

export interface OpenToolCall {
  readonly span: Span;
  readonly start: number;
  readonly tool: string;
}

export type ModelCallStart = Parameters<NonNullable<AiTelemetry["onLanguageModelCallStart"]>>[0];

export type ModelCallEnd = Parameters<NonNullable<AiTelemetry["onLanguageModelCallEnd"]>>[0];

/** The token counts of one model call; undefined is a count the provider did not give. */
export interface CallTokens {
  readonly input?: number | undefined;
  readonly output?: number | undefined;
  readonly cacheRead?: number | undefined;
  readonly cacheWrite?: number | undefined;
}
