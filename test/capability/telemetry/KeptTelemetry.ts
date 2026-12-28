import type { LogRecordExporter, ReadableLogRecord } from "@opentelemetry/sdk-logs";
import type { PushMetricExporter, ResourceMetrics } from "@opentelemetry/sdk-metrics";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace";
import type { SignalExporters } from "../../../src/capability/telemetry/types/telemetry.ts";
import type { ReceivedLog, ReceivedPoint, ReceivedSpan } from "./types/otlp.ts";

export class KeptTelemetry implements SignalExporters {
  public readonly traces: SpanExporter = {
    export: (batch, done) => {
      this.spanBatches.push(...batch);
      done({ code: 0 });
    },
    shutdown: async () => {},
  };

  public readonly metrics: PushMetricExporter = {
    export: (batch, done) => {
      this.metricBatches.push(batch);
      done({ code: 0 });
    },
    forceFlush: async () => {},
    shutdown: async () => {},
  };

  public readonly logs: LogRecordExporter = {
    export: (batch, done) => {
      this.logBatches.push(...batch);
      done({ code: 0 });
    },
    forceFlush: async () => {},
    shutdown: async () => {},
  };

  private readonly spanBatches: ReadableSpan[] = [];
  private readonly metricBatches: ResourceMetrics[] = [];
  private readonly logBatches: ReadableLogRecord[] = [];

  public get spans(): readonly ReceivedSpan[] {
    return this.spanBatches.map((span) => ({
      traceId: span.spanContext().traceId,
      spanId: span.spanContext().spanId,
      parentId: span.parentSpanContext?.spanId ?? "",
      name: span.name,
      kind: span.kind,
      start: span.startTime[0] * 1e9 + span.startTime[1],
      end: span.endTime[0] * 1e9 + span.endTime[1],
      status: span.status.code,
      attributes: { ...span.attributes },
      scope: span.instrumentationScope.name,
      resource: { ...span.resource.attributes },
    }));
  }

  public get points(): readonly ReceivedPoint[] {
    return this.metricBatches
      .flatMap((batch) => batch.scopeMetrics.flatMap((scope) => scope.metrics))
      .flatMap((metric) =>
        metric.dataPoints.map((point) => {
          const value = point.value as number | { readonly sum?: number; readonly count: number };

          return {
            metric: metric.descriptor.name,
            unit: metric.descriptor.unit,
            temporality: metric.aggregationTemporality,
            value: typeof value === "number" ? value : (value.sum ?? 0),
            count: typeof value === "number" ? 0 : value.count,
            attributes: { ...point.attributes },
          };
        }),
      );
  }

  public get lines(): readonly ReceivedLog[] {
    return this.logBatches.map((record) => ({
      severity: record.severityText ?? "",
      body: record.body,
      traceId: record.spanContext?.traceId ?? "",
      spanId: record.spanContext?.spanId ?? "",
      attributes: { ...record.attributes },
    }));
  }
}
