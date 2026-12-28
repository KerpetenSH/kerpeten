import { type ExportResult, ExportResultCode } from "@opentelemetry/core";
import type { BatchExporter } from "./types/telemetry.ts";

/** An exporter that keeps the first error of an export, which the SDK itself tells nobody. */
export class WatchedExporter<Batch> implements BatchExporter<Batch> {
  private readonly inner: BatchExporter<Batch>;
  private first: Error | undefined;

  public constructor(inner: BatchExporter<Batch>) {
    this.inner = inner;
  }

  public get failure(): Error | undefined {
    return this.first;
  }

  public export(batch: Batch, done: (result: ExportResult) => void): void {
    try {
      this.inner.export(batch, (result) => {
        if (result.code !== ExportResultCode.SUCCESS) this.first ??= result.error ?? new Error("the export failed");

        done(result);
      });
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));

      this.first ??= failure;
      done({ code: ExportResultCode.FAILED, error: failure });
    }
  }

  public async forceFlush(): Promise<void> {
    await this.inner.forceFlush?.();
  }

  public shutdown(): Promise<void> {
    return this.inner.shutdown();
  }
}
