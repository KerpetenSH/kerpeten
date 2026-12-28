import type { HarnessEvents, LlmToolCall, LlmToolResult } from "@kerpetensh/harness-kit";
import { SpanStatusCode, type Tracer } from "@opentelemetry/api";
import type { Capture } from "./Capture.ts";
import type { ReviewInstruments } from "./ReviewInstruments.ts";
import { openSpan } from "./telemetry-utils.ts";
import type { ActiveSpan, OpenToolCall } from "./types/telemetry.ts";

export class ToolCallSpans implements HarnessEvents {
  public readonly name = "telemetry";

  public readonly isolate = true;

  private readonly tracer: Tracer;
  private readonly instruments: ReviewInstruments;
  private readonly capture: Capture;
  private readonly parent: ActiveSpan;
  private readonly open = new Map<string, OpenToolCall>();

  public constructor(tracer: Tracer, instruments: ReviewInstruments, capture: Capture, parent: ActiveSpan) {
    this.tracer = tracer;
    this.instruments = instruments;
    this.capture = capture;
    this.parent = parent;
  }

  public onToolStart(call: LlmToolCall): void {
    this.end(call.id, "unfinished");

    const span = this.tracer.startSpan(
      `execute_tool ${call.name}`,
      {
        attributes: {
          "gen_ai.operation.name": "execute_tool",
          "gen_ai.tool.name": call.name,
          "gen_ai.tool.type": "function",
          "gen_ai.tool.call.id": call.id,
          "gen_ai.agent.name": this.parent.agent?.name,
          ...this.capture.attributes("tools", { "gen_ai.tool.call.arguments": call.input }),
        },
      },
      openSpan(this.parent).context,
    );

    this.open.set(call.id, { span, start: performance.now(), tool: call.name });
  }

  public onToolEnd(call: LlmToolCall, result: LlmToolResult): void {
    this.open
      .get(call.id)
      ?.span.setAttributes(this.capture.attributes("tools", { "gen_ai.tool.call.result": result.output }));

    this.end(call.id, result.isError ? "tool_error" : undefined);
  }

  public close(): void {
    for (const id of [...this.open.keys()]) this.end(id, "unfinished");
  }

  private end(id: string, error: string | undefined): void {
    const call = this.open.get(id);

    if (call === undefined) return;

    this.open.delete(id);

    const failed = error === undefined ? {} : { "error.type": error };

    if (error !== undefined) call.span.setAttributes(failed).setStatus({ code: SpanStatusCode.ERROR });

    call.span.end();

    this.instruments.toolCall((performance.now() - call.start) / 1000, {
      "gen_ai.tool.name": call.tool,
      "gen_ai.agent.name": this.parent.agent?.name,
      ...failed,
    });
  }
}
