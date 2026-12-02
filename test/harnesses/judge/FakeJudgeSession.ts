import type {
  CallUsage,
  ClosingAnswer,
  FinalizeOutcome,
  LlmSession,
  ToolPhaseHooks,
  ToolPhaseOutcome,
} from "@kerpetensh/harness-kit";
import type { z } from "zod";
import type { FakeJudgeAnswer } from "../types/harnesses.ts";
import type { FakeJudgeLlm } from "./FakeJudgeLlm.ts";

/**
 * A judge session that plays `answer`: it makes its tool calls, then its model steps, and writes the labels into the
 * notebook in its last step. A `stepError` is a failed model step before any labels are written. Without labels it
 * ends on its own with an empty notebook, or as a failed model step when it has an `error`; a session the harness
 * stopped ends as stopped.
 */
export class FakeJudgeSession implements LlmSession {
  public static readonly SUBMIT = "write_note";

  private readonly llm: FakeJudgeLlm;
  private readonly answer: FakeJudgeAnswer;

  public constructor(llm: FakeJudgeLlm, answer: FakeJudgeAnswer) {
    this.llm = llm;
    this.answer = answer;
  }

  public async runTools(hooks: ToolPhaseHooks): Promise<ToolPhaseOutcome> {
    const { name } = this.answer;

    this.llm.enter(name);

    try {
      if (this.answer.delayMs !== undefined) await Bun.sleep(this.answer.delayMs);

      this.answer.onRun?.();

      if (this.answer.throws === true) throw new Error(`session of ${name} broke`);

      for (let call = 0; call < (this.answer.toolCalls ?? 0); call++) {
        const result = await hooks.runTool({ id: `${name}-${call}`, name: "list_dir", input: { path: "." } });

        this.llm.toolOutputs.push(result.output);
      }

      const { labels, stepError } = this.answer;
      const total = this.answer.steps ?? 1;
      let steps = 0;
      let stopped = false;

      while (steps < total) {
        steps++;

        if (steps === total && labels !== undefined && stepError === undefined) {
          await hooks.runTool({
            id: `${name}-verdict`,
            name: FakeJudgeSession.SUBMIT,
            input: { key: "verdict", value: labels },
          });
        }

        hooks.onUsage(FakeJudgeSession.usage(this.answer.inputTokens ?? 100));

        stopped = hooks.shouldStop();

        if (stopped) break;
      }

      if (this.answer.throwsAfterUsage === true) throw new Error(`session of ${name} broke after a model call`);

      if (stepError !== undefined) return { ok: false, kind: "model_error", error: stepError, steps };

      if (!stopped && labels === undefined && this.answer.error !== undefined) {
        return { ok: false, kind: "model_error", error: this.answer.error, steps };
      }

      return { ok: true, steps };
    } finally {
      this.llm.leave(name);
    }
  }

  public async closingAnswer<T>(_output: z.ZodType<T>): Promise<ClosingAnswer<T> | undefined> {
    return undefined;
  }

  public async finalize<T>(_request: string, _output: z.ZodType<T>): Promise<FinalizeOutcome<T>> {
    throw new Error("a judge session has no final call");
  }

  private static usage(inputTokens: number): CallUsage {
    return { inputTokens, outputTokens: 10, cacheReadTokens: undefined, cacheWriteTokens: undefined };
  }
}
