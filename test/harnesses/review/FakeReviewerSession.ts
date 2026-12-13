import type {
  CallUsage,
  ClosingAnswer,
  FinalizeOutcome,
  LlmSession,
  SessionMessage,
  SummaryOutcome,
  ToolPhaseHooks,
  ToolPhaseOutcome,
} from "@kerpetensh/harness-kit";
import type { z } from "zod";
import type { FakeReviewerAnswer } from "../types/harnesses.ts";
import type { FakeReviewerLlm } from "./FakeReviewerLlm.ts";

export class FakeReviewerSession implements LlmSession {
  public static readonly CLOSING_INPUT_TOKENS = 50;
  public static readonly PART = /(?:This is|Review) part \d+ of \d+/;

  private readonly llm: FakeReviewerLlm;
  private readonly index: number;
  private latest: string;
  private written = 0;
  private answer: FakeReviewerAnswer = {};

  public constructor(llm: FakeReviewerLlm, index: number, context: string) {
    this.llm = llm;
    this.index = index;
    this.latest = context;
  }

  /** A message is added to the session's input, and the answer to it is the one for that message. */
  public send(message: string): void {
    this.llm.messages.push(message);
    this.latest = message;
    this.llm.contexts[this.index] = `${this.llm.contexts[this.index]}\n${message}`;
  }

  /** After a compaction the next answer is the one for the part that the kept messages name last. */
  public restart(messages: readonly SessionMessage[]): void {
    const texts = messages.map((message) => message.text);

    this.llm.restarts.push(texts);
    this.latest = texts.findLast((text) => FakeReviewerSession.PART.test(text)) ?? this.latest;
  }

  public recent(): string {
    return "";
  }

  public async summarize(): Promise<SummaryOutcome> {
    return { ok: true, summary: "## Ruled out\nwhat the session did so far", usage: FakeReviewerSession.usage(10) };
  }

  public async runTools(hooks: ToolPhaseHooks): Promise<ToolPhaseOutcome> {
    this.llm.enter();
    this.answer = this.llm.answerTo(this.llm.contexts[this.index] ?? "", this.latest);

    try {
      if (this.answer.delayMs !== undefined) await Bun.sleep(this.answer.delayMs);

      this.answer.onRun?.();

      if (this.answer.throws === true) throw new Error("the reviewer session broke");

      for (const [index, read] of (this.answer.reads ?? []).entries()) {
        const result = await hooks.runTool({ id: `read-${index}`, name: "read_file", input: read });

        this.llm.toolOutputs.push(result.output);
      }

      for (const finding of this.answer.findings ?? []) {
        await hooks.runTool({
          id: `note-${this.written}`,
          name: "write_note",
          input: { key: `finding-${++this.written}`, value: finding },
        });
      }

      hooks.onUsage(FakeReviewerSession.usage(this.answer.inputTokens ?? 100));

      if (hooks.shouldStop()) return { ok: true, steps: 1 };

      hooks.onUsage(FakeReviewerSession.usage(FakeReviewerSession.CLOSING_INPUT_TOKENS));

      if (this.answer.findings === undefined || this.answer.error !== undefined) {
        return { ok: false, kind: "model_error", error: this.answer.error ?? "no answer", steps: 2 };
      }

      return { ok: true, steps: 2 };
    } finally {
      this.llm.leave();
    }
  }

  public async closingAnswer<T>(_output: z.ZodType<T>): Promise<ClosingAnswer<T> | undefined> {
    return undefined;
  }

  public async finalize<T>(_request: string, _output: z.ZodType<T>): Promise<FinalizeOutcome<T>> {
    throw new Error("a reviewer session has no final call");
  }

  private static usage(inputTokens: number): CallUsage {
    return { inputTokens, outputTokens: 10, cacheReadTokens: undefined, cacheWriteTokens: undefined };
  }
}
