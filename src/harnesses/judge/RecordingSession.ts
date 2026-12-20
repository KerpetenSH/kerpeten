import {
  type CallUsage,
  type ClosingAnswer,
  type FinalizeOutcome,
  type LlmSession,
  type LlmToolResult,
  type ToolPhaseHooks,
  type ToolPhaseOutcome,
  UsageTally,
} from "@kerpetensh/harness-kit";
import type { z } from "zod";

export class RecordingSession implements LlmSession {
  public readonly send?: NonNullable<LlmSession["send"]>;
  public readonly restart?: NonNullable<LlmSession["restart"]>;
  public readonly recent?: NonNullable<LlmSession["recent"]>;
  public readonly summarize?: NonNullable<LlmSession["summarize"]>;

  private readonly inner: LlmSession;

  private readonly onToolResult: ((result: LlmToolResult) => void) | undefined;

  private readonly onRestart: (() => void) | undefined;

  private readonly tally = new UsageTally();

  private requestedToolCalls = 0;

  private pendingOverflowUsage: CallUsage | undefined;

  public constructor(inner: LlmSession, onToolResult?: (result: LlmToolResult) => void, onRestart?: () => void) {
    this.inner = inner;
    this.onToolResult = onToolResult;
    this.onRestart = onRestart;

    if (inner.send !== undefined) {
      const send = inner.send.bind(inner);

      this.send = (message, stable) => send(message, stable);
    }

    if (inner.restart !== undefined) {
      const restart = inner.restart.bind(inner);

      this.restart = (messages) => {
        this.pendingOverflowUsage = undefined;
        this.onRestart?.();
        restart(messages);
      };
    }

    if (inner.recent !== undefined) {
      const recent = inner.recent.bind(inner);

      this.recent = (maxChars) => recent(maxChars);
    }

    if (inner.summarize !== undefined) {
      const summarize = inner.summarize.bind(inner);

      this.summarize = async (request, signal, options) => {
        this.pendingOverflowUsage = undefined;

        const outcome = await summarize(request, signal, options);

        this.count([outcome.usage]);

        return outcome;
      };
    }
  }

  public get usage(): UsageTally {
    if (this.pendingOverflowUsage !== undefined) {
      this.count([this.pendingOverflowUsage]);
      this.pendingOverflowUsage = undefined;
    }

    return this.tally;
  }

  public get toolCalls(): number {
    return this.requestedToolCalls;
  }

  public async runTools(hooks: ToolPhaseHooks, signal: AbortSignal): Promise<ToolPhaseOutcome> {
    let failedStepUsage: CallUsage | undefined;

    try {
      const outcome = await this.inner.runTools(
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
            this.count([usage]);

            hooks.onUsage(usage);
          },
          onStepError: (usage) => {
            failedStepUsage = usage;

            if (hooks.onStepError !== undefined) hooks.onStepError(usage);
            else hooks.onUsage(usage);
          },
        },
        signal,
      );

      if (!outcome.ok && failedStepUsage !== undefined) {
        if (outcome.kind === "context_overflow") this.pendingOverflowUsage = failedStepUsage;
        else this.count([failedStepUsage]);
      }

      return outcome;
    } catch (error) {
      if (failedStepUsage !== undefined) this.count([failedStepUsage]);

      throw error;
    }
  }

  public async closingAnswer<T>(output: z.ZodType<T>): Promise<ClosingAnswer<T> | undefined> {
    return this.inner.closingAnswer(output);
  }

  public async finalize<T>(request: string, output: z.ZodType<T>, signal: AbortSignal): Promise<FinalizeOutcome<T>> {
    const outcome = await this.inner.finalize(request, output, signal);

    this.count(outcome.usage);

    return outcome;
  }

  private count(calls: readonly CallUsage[]): void {
    this.tally.add(
      calls.map((call) => ({
        inputTokens: this.known(call.inputTokens),
        outputTokens: this.known(call.outputTokens),
        cacheReadTokens: this.known(call.cacheReadTokens),
        cacheWriteTokens: this.known(call.cacheWriteTokens),
      })),
    );
  }

  private known(count: number | undefined): number | undefined {
    return count !== undefined && Number.isFinite(count) && count >= 0 ? count : undefined;
  }
}
