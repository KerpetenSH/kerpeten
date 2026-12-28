import type { AsyncLocalStorage } from "node:async_hooks";
import { SpanKind, SpanStatusCode, type Tracer } from "@opentelemetry/api";
import type { Telemetry as AiTelemetry } from "ai";
import type { Capture } from "./Capture.ts";
import type { ReviewInstruments } from "./ReviewInstruments.ts";
import { errorType, inputMessages, outputMessages, systemInstructions } from "./telemetry-utils.ts";
import type { ActiveSpan, CallTokens, ModelCallEnd, ModelCallStart, OpenModelCall } from "./types/telemetry.ts";

/**
 * Hears of every model call of the AI SDK and gives it a span below the span that is active where the call is made. A
 * call made outside a review gets none. The events hold the messages, so each attribute is picked by name.
 */
export class ModelCallSpans implements AiTelemetry {
  private readonly tracer: Tracer;
  private readonly instruments: ReviewInstruments;
  private readonly capture: Capture;
  private readonly active: AsyncLocalStorage<ActiveSpan>;
  private readonly open = new Map<string, OpenModelCall>();

  public constructor(
    tracer: Tracer,
    instruments: ReviewInstruments,
    capture: Capture,
    active: AsyncLocalStorage<ActiveSpan>,
  ) {
    this.tracer = tracer;
    this.instruments = instruments;
    this.capture = capture;
    this.active = active;
  }

  public onLanguageModelCallStart(event: ModelCallStart): void {
    const parent = this.active.getStore();

    if (parent === undefined) return;

    const metric = {
      "gen_ai.operation.name": "chat",
      "gen_ai.provider.name": event.provider.split(".")[0] ?? event.provider,
      "gen_ai.request.model": event.modelId,
      "gen_ai.agent.name": parent.agent?.name,
    };

    const span = this.tracer.startSpan(
      `chat ${event.modelId}`,
      {
        kind: SpanKind.CLIENT,
        attributes: {
          ...metric,
          "gen_ai.request.max_tokens": event.maxOutputTokens,
          ...(this.capture.opens("prompts") ? this.prompt(event) : {}),
        },
      },
      parent.context,
    );

    this.open.set(event.callId, {
      span,
      start: performance.now(),
      parent,
      metric,
      tools: new Set(event.tools?.map((tool) => String(tool.name))),
    });
  }

  public onLanguageModelCallEnd(event: ModelCallEnd): void {
    const call = this.open.get(event.callId);

    if (call === undefined) return;

    const { inputTokens, outputTokens, inputTokenDetails } = event.usage;

    call.span.setAttributes({
      "gen_ai.response.model": event.modelId,
      "gen_ai.response.id": event.responseId,
      "gen_ai.response.finish_reasons": [event.finishReason],
      "gen_ai.usage.input_tokens": inputTokens,
      "gen_ai.usage.output_tokens": outputTokens,
      "gen_ai.usage.cache_read.input_tokens": inputTokenDetails.cacheReadTokens,
      "gen_ai.usage.cache_write.input_tokens": inputTokenDetails.cacheWriteTokens,
      ...(this.capture.opens("prompts")
        ? this.capture.attributes("prompts", { "gen_ai.output.messages": outputMessages(event) })
        : {}),
    });

    this.end(event.callId, call, {
      input: inputTokens,
      output: outputTokens,
      cacheRead: inputTokenDetails.cacheReadTokens,
      cacheWrite: inputTokenDetails.cacheWriteTokens,
    });

    this.refusedTools(event, call);
  }

  public onError(event: unknown): void {
    if (typeof event !== "object" || event === null || !("callId" in event) || !("error" in event)) return;

    const call = this.open.get(String(event.callId));

    if (call === undefined) return;

    this.end(String(event.callId), call, {}, errorType(event.error));
  }

  /** A tool call the SDK refuses never reaches the tool, so no listener hears of it. Its name is the model's own text. */
  private refusedTools({ content }: ModelCallEnd, { parent, tools }: OpenModelCall): void {
    for (const part of content) {
      if (part.type !== "tool-call" || part.invalid !== true) continue;

      const name = tools.has(part.toolName) ? part.toolName : "_OTHER";

      this.tracer
        .startSpan(
          `execute_tool ${name}`,
          {
            attributes: {
              "gen_ai.operation.name": "execute_tool",
              "gen_ai.tool.name": name,
              "gen_ai.tool.call.id": part.toolCallId,
              "gen_ai.agent.name": parent.agent?.name,
              "error.type": "invalid_tool_call",
              ...this.capture.attributes("tools", { "gen_ai.tool.call.arguments": part.input }),
            },
          },
          parent.context,
        )
        .setStatus({ code: SpanStatusCode.ERROR })
        .end();
    }
  }

  private prompt(event: ModelCallStart) {
    return this.capture.attributes("prompts", {
      "gen_ai.system_instructions": systemInstructions(event.instructions),
      "gen_ai.input.messages": inputMessages(event.messages),
    });
  }

  private end(id: string, call: OpenModelCall, tokens: CallTokens, error?: string): void {
    const { span, start, parent, metric } = call;
    const failed = error === undefined ? {} : { "error.type": error };

    this.open.delete(id);

    if (error !== undefined) span.setAttributes(failed).setStatus({ code: SpanStatusCode.ERROR });

    span.end();

    if (parent.agent !== undefined) {
      parent.agent.tokens.input += tokens.input ?? 0;
      parent.agent.tokens.output += tokens.output ?? 0;
    }

    this.instruments.modelCall((performance.now() - start) / 1000, tokens, { ...metric, ...failed });
  }
}
