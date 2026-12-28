import type { Logger, Meter, Tracer } from "@opentelemetry/api";
import { defaultResource, resourceFromAttributes } from "@opentelemetry/resources";
import { BatchLogRecordProcessor, LoggerProvider, type ReadableLogRecord } from "@opentelemetry/sdk-logs";
import {
  AggregationTemporality,
  MeterProvider,
  PeriodicExportingMetricReader,
  type ResourceMetrics,
} from "@opentelemetry/sdk-metrics";
import { BatchSpanProcessor, type ReadableSpan, TracerProvider } from "@opentelemetry/sdk-trace";
import pkg from "../../../package.json" with { type: "json" };
import type { SignalExporters, SignalFailure, SignalPipeline, TelemetrySettings } from "./types/telemetry.ts";
import { WatchedExporter } from "./WatchedExporter.ts";

/**
 * The tracer, meter and logger of one review, each sending to its exporter. None is registered globally, so the spans
 * of another library never get in. A signal without an exporter is recorded and sent nowhere.
 */
export class SignalPipelines {
  public static readonly CLOSE_LIMIT_MS = 4_500;

  private static readonly SCOPE = "kerpeten";

  private static readonly BATCH = { maxExportBatchSize: 128, maxQueueSize: 10_000 };

  public readonly tracer: Tracer;
  public readonly meter: Meter;
  public readonly logger: Logger;
  private readonly pipelines: readonly SignalPipeline[];

  public constructor(settings: TelemetrySettings, exporters: SignalExporters) {
    const resource = defaultResource().merge(resourceFromAttributes({ ...settings.resource }));
    const traces = exporters.traces && new WatchedExporter<ReadableSpan[]>(exporters.traces);
    const metrics = exporters.metrics && new WatchedExporter<ResourceMetrics>(exporters.metrics);
    const logs = exporters.logs && new WatchedExporter<ReadableLogRecord[]>(exporters.logs);

    const tracers = new TracerProvider({
      resource,
      spanProcessors: traces ? [new BatchSpanProcessor({ exporter: traces, ...SignalPipelines.BATCH })] : [],
    });

    const meters = new MeterProvider({
      resource,
      readers: metrics ? [this.reader(metrics, settings.temporality)] : [],
    });

    const loggers = new LoggerProvider({
      resource,
      processors: logs ? [new BatchLogRecordProcessor({ exporter: logs, ...SignalPipelines.BATCH })] : [],
    });

    this.tracer = tracers.getTracer(SignalPipelines.SCOPE, pkg.version);
    this.meter = meters.getMeter(SignalPipelines.SCOPE, pkg.version);
    this.logger = loggers.getLogger(SignalPipelines.SCOPE, pkg.version);

    this.pipelines = [
      ...(traces ? [{ signal: "traces", exporter: traces, provider: tracers } as const] : []),
      ...(metrics ? [{ signal: "metrics", exporter: metrics, provider: meters } as const] : []),
      ...(logs ? [{ signal: "logs", exporter: logs, provider: loggers } as const] : []),
    ];
  }

  /** Sends what is left of every signal at the same time, waits at most `CLOSE_LIMIT_MS`, and gives what did not arrive. */
  public async close(): Promise<readonly SignalFailure[]> {
    const limit = Promise.withResolvers<false>();
    const timer = setTimeout(() => limit.resolve(false), SignalPipelines.CLOSE_LIMIT_MS);

    try {
      const failures = await Promise.all(
        this.pipelines.map(async ({ signal, exporter, provider }) => {
          const ended = await Promise.race([this.ended(provider), limit.promise]);

          if (exporter.failure !== undefined) return { signal, reason: this.reason(exporter.failure) };

          if (ended === true) return undefined;

          return {
            signal,
            reason:
              ended === false
                ? `the collector did not answer within ${SignalPipelines.CLOSE_LIMIT_MS / 1000} seconds`
                : this.reason(ended),
          };
        }),
      );

      return failures.filter((failure) => failure !== undefined);
    } finally {
      clearTimeout(timer);
    }
  }

  private async ended(provider: SignalPipeline["provider"]): Promise<true | Error> {
    try {
      await provider.shutdown();

      return true;
    } catch (error) {
      return error instanceof Error ? error : new Error(String(error));
    }
  }

  private reason(error: Error): string {
    const code = "code" in error && error.code !== undefined ? ` (${String(error.code)})` : "";

    return `${error.message === "" ? error.name : error.message}${code}`;
  }

  private reader(
    exporter: WatchedExporter<ResourceMetrics>,
    temporality: TelemetrySettings["temporality"],
  ): PeriodicExportingMetricReader {
    const chosen = temporality === "cumulative" ? AggregationTemporality.CUMULATIVE : AggregationTemporality.DELTA;

    return new PeriodicExportingMetricReader({
      exporter: {
        export: (metrics, done) => exporter.export(metrics, done),
        forceFlush: () => exporter.forceFlush(),
        shutdown: () => exporter.shutdown(),
        selectAggregationTemporality: () => chosen,
      },
    });
  }
}
