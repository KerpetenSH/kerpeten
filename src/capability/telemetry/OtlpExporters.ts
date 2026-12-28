import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-proto";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import type { SignalExporters, SignalTarget, TelemetrySettings } from "./types/telemetry.ts";

export class OtlpExporters implements SignalExporters {
  public readonly traces: SignalExporters["traces"];
  public readonly metrics: SignalExporters["metrics"];
  public readonly logs: SignalExporters["logs"];

  public constructor({ signals }: TelemetrySettings) {
    const { traces, metrics, logs } = signals;

    this.traces = traces === undefined ? undefined : new OTLPTraceExporter(this.config(traces));
    this.metrics = metrics === undefined ? undefined : new OTLPMetricExporter(this.config(metrics));
    this.logs = logs === undefined ? undefined : new OTLPLogExporter(this.config(logs));
  }

  private config({ url, headers, timeoutMs }: SignalTarget) {
    return { url, headers: { ...headers }, timeoutMillis: timeoutMs };
  }
}
