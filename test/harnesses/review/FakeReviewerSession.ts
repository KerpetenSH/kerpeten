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

/**
 * A reviewer session that plays `answer`: one model step makes its reads and writes each finding into the notebook,
 * and a second one is the closing reply. Without findings the second step fails with `error`.
 */
export class FakeReviewerSession implements LlmSession {
  public static readonly CLOSING_INPUT_TOKENS = 50;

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

      for (const [index, finding] of (this.answer.findings ?? []).entries()) {
        await hooks.runTool({
          id: `note-${index}`,
          name: "write_note",
          input: { key: `finding-${index + 1}`, value: finding },
        });
      }

      hooks.onUsage(FakeReviewerSession.usage(this.answer.inputTokens ?? 100));

      if (hooks.shouldStop()) return { ok: true, steps: 1 };

      hooks.onUsage(FakeReviewerSession.usage(FakeReviewerSession.CLOSING_INPUT_TOKENS));

      if (this.answer.findings === undefined) {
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
