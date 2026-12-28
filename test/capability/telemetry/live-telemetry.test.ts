import { describe, expect, test } from "bun:test";
import { LiveTelemetry } from "../../../src/capability/telemetry/LiveTelemetry.ts";
import { SignalPipelines } from "../../../src/capability/telemetry/SignalPipelines.ts";
import { telemetrySettings } from "../../../src/capability/telemetry/telemetry-utils.ts";
import type { SignalExporters, TelemetrySettings } from "../../../src/capability/telemetry/types/telemetry.ts";
import { KeptTelemetry } from "./KeptTelemetry.ts";

const settings = telemetrySettings({
  KERPETEN_TELEMETRY: "otlp",
  OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:1",
  OTEL_EXPORTER_OTLP_HEADERS: "authorization=Bearer%20header-secret",
  OTEL_LOGS_EXPORTER: "otlp",
}) as TelemetrySettings;

const call = { id: "1", name: "grep", input: { pattern: "x" } };

describe("live telemetry", () => {
  test("a tool call that never ends has its span ended with the run of its agent", async () => {
    const kept = new KeptTelemetry();
    const live = new LiveTelemetry(settings, kept);

    await live.review(async () => {
      await live.agent({ name: "reviewer", model: "m" }, async (events) => {
        for (const listener of events) listener.onToolStart?.(call);

        return {};
      });

      return 0;
    });

    await live.close();

    expect(kept.spans.map((span) => [span.name, span.attributes["error.type"]])).toEqual([
      ["execute_tool grep", "unfinished"],
      ["invoke_agent reviewer", undefined],
      ["kerpeten review", undefined],
    ]);
  });

  test("the finding that was open when a session failed is marked, and the one before it is not", async () => {
    const run = async (end: () => { partialReason?: string }) => {
      const kept = new KeptTelemetry();
      const live = new LiveTelemetry(settings, kept);

      const ended = live.review(async () => {
        await live.agent({ name: "judge", model: "m", findings: 2 }, async (events) => {
          for (const listener of events) listener.onAssignment?.({ text: "one", log: { finding: 1 } }, 0);
          for (const listener of events) listener.onAssignment?.({ text: "two", log: { finding: 2 } }, 1);

          return end();
        });

        return 0;
      });

      const rejected = await ended.then(
        () => undefined,
        (error: unknown) => error,
      );

      await live.close();

      const spans = kept.spans
        .filter((span) => span.name === "judge.finding")
        .map((span) => [span.attributes["kerpeten.finding.number"], span.attributes["error.type"], span.status]);

      return { rejected, spans };
    };

    const error = new RangeError("secret");

    const failed = await run(() => ({ partialReason: "model_error" }));

    const thrown = await run(() => {
      throw error;
    });

    expect(failed).toEqual({
      rejected: undefined,
      spans: [
        [1, undefined, 0],
        [2, "model_error", 2],
      ],
    });

    expect(thrown.rejected).toBe(error);

    expect(thrown.spans).toEqual([
      [1, undefined, 0],
      [2, "RangeError", 2],
    ]);

    expect(await run(() => ({}))).toEqual({
      rejected: undefined,
      spans: [
        [1, undefined, 0],
        [2, undefined, 0],
      ],
    });
  });

  test("an answer that is a failure marks the agent and its stage, though nothing was thrown", async () => {
    const kept = new KeptTelemetry();
    const live = new LiveTelemetry(settings, kept);

    await live.review(async () => {
      await live.span("review.audit", {}, () =>
        live.agent({ name: "publication_audit", model: "m" }, async () => ({ ok: false, kind: "invalid_output" })),
      );

      return 0;
    });

    await live.close();

    expect(kept.spans.map((span) => [span.name, span.attributes["error.type"], span.status])).toEqual([
      ["invoke_agent publication_audit", "invalid_output", 2],
      ["review.audit", "invalid_output", 2],
      ["kerpeten review", undefined, 0],
    ]);
  });

  test("an error passes through as it is, and each span it ends gets its type", async () => {
    const kept = new KeptTelemetry();
    const live = new LiveTelemetry(settings, kept);
    const error = new RangeError("secret");

    const ended = live.review(async () => {
      await live.span("review.judge", {}, () =>
        live.agent({ name: "judge", model: "m" }, () => {
          throw error;
        }),
      );

      return 0;
    });

    expect(await ended.catch((caught: unknown) => caught)).toBe(error);

    await live.close();

    expect(kept.spans.map((span) => [span.name, span.attributes["error.type"], span.status])).toEqual([
      ["invoke_agent judge", "RangeError", 2],
      ["review.judge", "RangeError", 2],
      ["kerpeten review", "RangeError", 2],
    ]);

    expect(kept.spans.at(-1)?.attributes["kerpeten.review.outcome"]).toBe("failed");
    expect(JSON.stringify(kept.spans)).not.toContain("secret");
  });

  test("an exporter that fails is reported once for its signal, without a credential, and the others are not", async () => {
    const kept = new KeptTelemetry();

    const failing: SignalExporters = {
      traces: {
        export: (_batch, done) => done({ code: 1, error: new Error("refused header-secret") }),
        shutdown: async () => {},
      },
      metrics: kept.metrics,
      logs: {
        export: () => {
          throw new TypeError("no log store");
        },
        forceFlush: async () => {},
        shutdown: async () => {},
      },
    };

    const live = new LiveTelemetry(settings, failing);

    await live.review(async () => {
      live.log("info", "a line", {});

      return 0;
    });

    expect(await live.close()).toEqual([
      { signal: "traces", reason: "refused [token]" },
      { signal: "logs", reason: "no log store" },
    ]);
  });

  test("an exporter that never answers is waited for no longer than the limit", async () => {
    const live = new LiveTelemetry(settings, {
      traces: { export: () => {}, shutdown: async () => {} },
      metrics: undefined,
      logs: undefined,
    });

    await live.review(async () => 0);

    const start = performance.now();

    expect(await live.close()).toEqual([
      { signal: "traces", reason: "the collector did not answer within 4.5 seconds" },
    ]);

    expect(performance.now() - start).toBeLessThan(SignalPipelines.CLOSE_LIMIT_MS + 300);
  });
});
