import { AsyncLocalStorage } from "node:async_hooks";
import { ExitCode, type HarnessEvents } from "@kerpetensh/harness-kit";
import { type Logger, ROOT_CONTEXT, SeverityNumber, SpanStatusCode, type Tracer, trace } from "@opentelemetry/api";
import { registerTelemetry } from "ai";
import type { LogFields, LogLevel } from "../../log/types/log.ts";
import { AssignmentSpans } from "./AssignmentSpans.ts";
import { Capture } from "./Capture.ts";
import { ModelCallSpans } from "./ModelCallSpans.ts";
import { ReviewInstruments } from "./ReviewInstruments.ts";
import { SignalPipelines } from "./SignalPipelines.ts";
import { ToolCallSpans } from "./ToolCallSpans.ts";
import {
  definedAttributes,
  errorType,
  logAttributes,
  newAgent,
  openSpan,
  resultFailure,
  usageAttributes,
} from "./telemetry-utils.ts";
import type {
  ActiveSpan,
  AgentCall,
  AgentResult,
  ReportedFinding,
  SignalExporters,
  SignalFailure,
  TelemetryAttributes,
  TelemetrySettings,
} from "./types/telemetry.ts";

/** What `Telemetry` hands its calls to when telemetry is on. It is loaded only then, and the SDK of OpenTelemetry with it. */
export class LiveTelemetry {
  private static readonly SEVERITY: Readonly<Record<LogLevel, SeverityNumber>> = {
    debug: SeverityNumber.DEBUG,
    info: SeverityNumber.INFO,
    warn: SeverityNumber.WARN,
    error: SeverityNumber.ERROR,
  };

  private static readonly OUTCOME = "kerpeten.review.outcome";

  private static readonly REVIEW_METRIC: readonly string[] = [
    "kerpeten.review.mode",
    "kerpeten.review.scope",
    "vcs.provider.name",
  ];

  private readonly active = new AsyncLocalStorage<ActiveSpan>();
  private readonly capture: Capture;
  private readonly pipelines: SignalPipelines;
  private readonly tracer: Tracer;
  private readonly logger: Logger;
  private readonly instruments: ReviewInstruments;

  public constructor(settings: TelemetrySettings, exporters: SignalExporters) {
    this.capture = new Capture(settings);
    this.pipelines = new SignalPipelines(settings, exporters);
    this.tracer = this.pipelines.tracer;
    this.logger = this.pipelines.logger;
    this.instruments = new ReviewInstruments(this.pipelines.meter);

    registerTelemetry(new ModelCallSpans(this.tracer, this.instruments, this.capture, this.active));
  }

  public async review(run: () => Promise<number>): Promise<number> {
    const start = performance.now();
    const root = this.started("kerpeten review", {}, ROOT_CONTEXT);
    let code: number = ExitCode.FAILED;

    try {
      code = await this.active.run(root, run);

      return code;
    } catch (error) {
      this.add(root, { "error.type": errorType(error) });

      throw error;
    } finally {
      this.add(root, this.ending(root, code));

      root.span.end();

      this.instruments.review((performance.now() - start) / 1000, {
        [LiveTelemetry.OUTCOME]: root.described.get(LiveTelemetry.OUTCOME),
        ...Object.fromEntries(LiveTelemetry.REVIEW_METRIC.map((name) => [name, root.described.get(name)])),
      });
    }
  }

  public describe(attributes: TelemetryAttributes): void {
    const active = this.active.getStore();

    if (active !== undefined) this.add(active, attributes);
  }

  public span<T>(name: string, attributes: TelemetryAttributes, run: () => Promise<T>): Promise<T> {
    return this.within(this.started(name, attributes), run);
  }

  public async agent<T extends object>(
    call: AgentCall,
    run: (events: readonly HarnessEvents[]) => Promise<T>,
  ): Promise<T> {
    const agent = newAgent(call.name);
    const span: ActiveSpan = { ...this.started(`invoke_agent ${call.name}`, this.agentAttributes(call)), agent };
    const tools = new ToolCallSpans(this.tracer, this.instruments, this.capture, span);

    const assignments = new AssignmentSpans(call, span, (name, attributes) => ({
      ...this.started(name, { "gen_ai.agent.name": call.name, ...attributes }, span.context),
      agent: newAgent(call.name, agent),
    }));

    return this.within(span, async () => {
      try {
        const result = await run([assignments, tools]);

        this.add(span, this.resultAttributes(result));
        assignments.close(resultFailure(result));

        return result;
      } catch (error) {
        assignments.close(errorType(error));

        throw error;
      } finally {
        tools.close();

        this.add(span, usageAttributes(agent));
      }
    });
  }

  public findings(findings: readonly ReportedFinding[]): void {
    for (const finding of findings) {
      const { span } = this.started("finding", {
        "kerpeten.extra_review.name": finding.extra_review,
        "kerpeten.finding.category": finding.category,
        "kerpeten.finding.action": finding.action,
        "kerpeten.finding.priority": finding.priority,
        "kerpeten.finding.score": finding.score,
        "kerpeten.finding.verdict": finding.verdict,
        "kerpeten.finding.impact": finding.impact,
        "kerpeten.finding.trigger": finding.trigger,
        "kerpeten.finding.origin": finding.origin,
        ...this.capture.attributes("findings", {
          "kerpeten.finding.title": finding.title,
          "kerpeten.finding.body": finding.body,
          "kerpeten.finding.fix": finding.fix,
        }),
        ...this.capture.attributes("paths", {
          "kerpeten.finding.file": finding.file,
          "kerpeten.finding.start_line": finding.start_line,
          "kerpeten.finding.end_line": finding.end_line,
        }),
      });

      span.end();
      this.instruments.finding(finding);
    }
  }

  public log(level: LogLevel, message: string, fields: LogFields): void {
    const active = this.active.getStore();

    this.logger.emit({
      severityNumber: LiveTelemetry.SEVERITY[level],
      severityText: level.toUpperCase(),
      body: message,
      attributes: logAttributes(fields, this.capture),
      ...(active === undefined ? {} : { context: openSpan(active).context }),
    });
  }

  public async close(): Promise<readonly SignalFailure[]> {
    const failures = await this.pipelines.close();

    return failures.map(({ signal, reason }) => ({ signal, reason: this.capture.redacted(reason) }));
  }

  private started(name: string, attributes: TelemetryAttributes, parent = this.active.getStore()?.context): ActiveSpan {
    const context = parent ?? ROOT_CONTEXT;
    const span = this.tracer.startSpan(name, { attributes: definedAttributes(attributes) }, context);

    return { span, context: trace.setSpan(context, span), described: new Map() };
  }

  private async within<T>(active: ActiveSpan, run: () => Promise<T>): Promise<T> {
    try {
      const result = await this.active.run(active, run);

      this.add(active, { "error.type": resultFailure(result) });

      return result;
    } catch (error) {
      this.add(active, { "error.type": errorType(error) });

      throw error;
    } finally {
      active.span.end();
    }
  }

  private add({ span, described }: ActiveSpan, attributes: TelemetryAttributes): void {
    const defined = definedAttributes(attributes);

    for (const [name, value] of Object.entries(defined)) described.set(name, value);

    span.setAttributes(defined);

    if (defined["error.type"] !== undefined) span.setStatus({ code: SpanStatusCode.ERROR });
  }

  private ending({ described }: ActiveSpan, code: number): TelemetryAttributes {
    const told = described.get(LiveTelemetry.OUTCOME);
    const exit = { "process.exit.code": code };

    if (code === ExitCode.OK) return { ...exit, [LiveTelemetry.OUTCOME]: told ?? "success" };

    const outcome =
      code === ExitCode.USAGE ? "usage_error" : told === "comments_not_written" ? "comments_not_written" : "failed";

    return { ...exit, [LiveTelemetry.OUTCOME]: outcome, "error.type": described.get("error.type") ?? outcome };
  }

  private agentAttributes(call: AgentCall): TelemetryAttributes {
    return {
      "gen_ai.operation.name": "invoke_agent",
      "gen_ai.agent.name": call.name,
      "gen_ai.request.model": call.model,
      "kerpeten.prompt.version": call.promptVersion,
      "kerpeten.extra_review.name": call.extraReview,
      "kerpeten.part.number": call.part,
      "kerpeten.part.count": call.parts,
      "kerpeten.finding.number": call.finding,
      "kerpeten.finding.count": call.findings,
      ...this.capture.attributes("paths", { "kerpeten.part.files": call.files }),
    };
  }

  private resultAttributes(result: AgentResult): TelemetryAttributes {
    const { partialReason, steps, toolCalls, compactions } = result;

    return {
      "kerpeten.agent.steps": steps,
      "kerpeten.agent.tool_calls": toolCalls,
      "kerpeten.agent.compactions": compactions,
      "kerpeten.agent.partial_reason": partialReason,
    };
  }
}
