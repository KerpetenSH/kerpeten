import { Inject, OnStop } from "@asenajs/ioc";
import { Capability, type HarnessEvents } from "@kerpetensh/harness-kit";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { Logger } from "../../log/Logger.ts";
import type { LogCopy } from "../../log/types/log.ts";
import type { LiveTelemetry } from "./LiveTelemetry.ts";
import { telemetrySettings } from "./telemetry-utils.ts";
import type { AgentCall, ReportedFinding, TelemetryAttributes } from "./types/telemetry.ts";

/** While telemetry is off every method only runs what it is given, so a caller never asks whether it is on. */
@Capability({
  name: "telemetry",
  description:
    "Sends the trace, the metrics and, when asked for, the log lines of a review to the OpenTelemetry collector that the OTEL_* variables name, over OTLP. It is off unless KERPETEN_TELEMETRY is otlp, and it sends no prompt, code, path, finding text or error message unless KERPETEN_TELEMETRY_CAPTURE opens them.",
})
export class Telemetry {
  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  @Inject(Names.TELEMETRY_EXPORTERS)
  private readonly createExporters!: Instances[Names.TELEMETRY_EXPORTERS];

  @Inject(Logger)
  private readonly logger!: Logger;

  private live: LiveTelemetry | undefined;

  public readonly log: LogCopy = (level, message, fields) => this.live?.log(level, message, fields);

  /** Turns telemetry on when the environment asks for it; a wrong setting throws a `UsageError`. */
  public async open(): Promise<void> {
    const settings = telemetrySettings(this.env);

    if (settings === undefined) return;

    const { LiveTelemetry } = await import("./LiveTelemetry.ts");

    this.live = new LiveTelemetry(settings, await this.createExporters(settings));
  }

  public review(run: () => Promise<number>): Promise<number> {
    return this.live === undefined ? run() : this.live.review(run);
  }

  /** Adds attributes to the span that is open here; `error.type` marks it as failed. */
  public describe(attributes: TelemetryAttributes): void {
    this.live?.describe(attributes);
  }

  public span<T>(name: string, attributes: TelemetryAttributes, run: () => Promise<T>): Promise<T> {
    return this.live === undefined ? run() : this.live.span(name, attributes, run);
  }

  /** Runs one agent. `events` go into the options of its harness, so that its tool calls are seen. */
  public agent<T extends object>(call: AgentCall, run: (events: readonly HarnessEvents[]) => Promise<T>): Promise<T> {
    return this.live === undefined ? run([]) : this.live.agent(call, run);
  }

  public findings(findings: readonly ReportedFinding[]): void {
    this.live?.findings(findings);
  }

  /** Sends what is left. A collector that fails leaves a warning for each signal and changes nothing else. */
  @OnStop()
  public async close(): Promise<void> {
    const { live } = this;

    this.live = undefined;

    for (const { signal, reason } of (await live?.close()) ?? []) {
      this.logger.warn("telemetry not delivered in full", { signal, reason });
    }
  }
}
