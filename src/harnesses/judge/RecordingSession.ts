import {
  type CallUsage,
  type ClosingAnswer,
  type FinalizeOutcome,
  type LlmFailureKind,
  type LlmSession,
  type LlmToolResult,
  type ToolPhaseHooks,
  type ToolPhaseOutcome,
  UsageTally,
} from "@kerpetensh/harness-kit";
import type { z } from "zod";

/**
 * Wraps a model session and records what it did: the usage of every model call and the tool calls the model asked
 * for. A token count that is not a finite number of at least 0 is recorded as unknown. `onToolResult`, when given,
 * sees the result of every tool call that ran, as the model gets it. The closing answer is forwarded to the wrapped
 * session; its usage is not recorded again, since the tool phase already reported that step.
 */
export class RecordingSession implements LlmSession {
  private readonly inner: LlmSession;

  private readonly onToolResult: ((result: LlmToolResult) => void) | undefined;

  private readonly tally = new UsageTally();

  private failure: LlmFailureKind | undefined;

  private requestedToolCalls = 0;

  public constructor(inner: LlmSession, onToolResult?: (result: LlmToolResult) => void) {
    this.inner = inner;
    this.onToolResult = onToolResult;
  }

  public get finalFailure(): LlmFailureKind | undefined {
    return this.failure;
  }

  public get usage(): UsageTally {
    return this.tally;
  }

  /** The tool calls the model asked for, run or refused, with no tool limit applied. */
  public get toolCalls(): number {
    return this.requestedToolCalls;
  }

  public runTools(hooks: ToolPhaseHooks, signal: AbortSignal): Promise<ToolPhaseOutcome> {
    return this.inner.runTools(
      {
        ...hooks,
        runTool: async (call) => {
          this.requestedToolCalls++;

          const result = await hooks.runTool(call);

          this.onToolResult?.(result);

          return result;
        },
        onRefusedCall: (call, error) => {
          this.requestedToolCalls++;

          hooks.onRefusedCall(call, error);
        },
        onUsage: (usage) => {
          this.record([usage]);

          hooks.onUsage(usage);
        },
      },
      signal,
    );
  }

  public async closingAnswer<T>(output: z.ZodType<T>): Promise<ClosingAnswer<T> | undefined> {
    const answer = await this.inner.closingAnswer(output);

    if (answer?.ok === true) this.failure = undefined;

    return answer;
  }

  public async finalize<T>(request: string, output: z.ZodType<T>, signal: AbortSignal): Promise<FinalizeOutcome<T>> {
    const outcome = await this.inner.finalize(request, output, signal);

    this.record(outcome.usage);

    this.failure = outcome.ok ? undefined : outcome.kind;

    return outcome;
  }

  private record(calls: readonly CallUsage[]): void {
    this.tally.add(
      calls.map((call) => ({
        inputTokens: RecordingSession.known(call.inputTokens),
        outputTokens: RecordingSession.known(call.outputTokens),
        cacheReadTokens: RecordingSession.known(call.cacheReadTokens),
        cacheWriteTokens: RecordingSession.known(call.cacheWriteTokens),
      })),
    );
  }

  private static known(count: number | undefined): number | undefined {
    return count !== undefined && Number.isFinite(count) && count >= 0 ? count : undefined;
  }
}
