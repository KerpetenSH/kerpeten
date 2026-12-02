import type {
  CallUsage,
  ClosingAnswer,
  FinalizeOutcome,
  LlmSession,
  ToolPhaseHooks,
  ToolPhaseOutcome,
} from "@kerpetensh/harness-kit";
import type { z } from "zod";
import type { FakeReviewerAnswer } from "../types/harnesses.ts";
import type { FakeReviewerLlm } from "./FakeReviewerLlm.ts";

export class FakeReviewerSession implements LlmSession {
  public static readonly FINAL_INPUT_TOKENS = 50;

  private readonly llm: FakeReviewerLlm;
  private readonly answer: FakeReviewerAnswer;

  public constructor(llm: FakeReviewerLlm, answer: FakeReviewerAnswer) {
    this.llm = llm;
    this.answer = answer;
  }

  public async runTools(hooks: ToolPhaseHooks): Promise<ToolPhaseOutcome> {
    this.llm.enter();

    try {
      if (this.answer.delayMs !== undefined) await Bun.sleep(this.answer.delayMs);

      this.answer.onRun?.();

      if (this.answer.throws === true) throw new Error("the reviewer session broke");

      for (const [index, read] of (this.answer.reads ?? []).entries()) {
        const result = await hooks.runTool({ id: `read-${index}`, name: "read_file", input: read });

        this.llm.toolOutputs.push(result.output);
      }

      hooks.onUsage(FakeReviewerSession.usage(this.answer.inputTokens ?? 100));
      hooks.shouldStop();

      return { ok: true, steps: 1 };
    } finally {
      this.llm.leave();
    }
  }

  public async closingAnswer<T>(_output: z.ZodType<T>): Promise<ClosingAnswer<T> | undefined> {
    return undefined;
  }

  public async finalize<T>(_request: string, output: z.ZodType<T>): Promise<FinalizeOutcome<T>> {
    const usage = [FakeReviewerSession.usage(FakeReviewerSession.FINAL_INPUT_TOKENS)];

    if (this.answer.findings === undefined) {
      return { ok: false, kind: "model_error", error: this.answer.error ?? "no answer", usage };
    }

    return { ok: true, value: output.parse({ findings: this.answer.findings }), usage };
  }

  private static usage(inputTokens: number): CallUsage {
    return { inputTokens, outputTokens: 10, cacheReadTokens: undefined, cacheWriteTokens: undefined };
  }
}
