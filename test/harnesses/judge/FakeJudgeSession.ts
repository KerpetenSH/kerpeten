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
import type { FakeJudgeAnswer } from "../types/harnesses.ts";
import type { FakeJudgeLlm } from "./FakeJudgeLlm.ts";

export class FakeJudgeSession implements LlmSession {
  public static readonly SUBMIT = "write_note";

  private static readonly KEY = /under the key "([^"]+)"/;

  private readonly llm: FakeJudgeLlm;
  private readonly index: number;
  private readonly consolidation: boolean;
  private latest: string;
  private answer: FakeJudgeAnswer = { name: "" };

  public constructor(llm: FakeJudgeLlm, index: number, context: string, consolidation = false) {
    this.llm = llm;
    this.index = index;
    this.consolidation = consolidation;
    this.latest = context;
  }

  /** A message is added to the session's input, and the answer to a finding is the one for its message. */
  public send(message: string): void {
    this.latest = message;
    this.llm.contexts[this.index] = `${this.llm.contexts[this.index]}\n${message}`;
  }

  /** After a compaction the next answer is the one for the finding that the kept messages name last. */
  public restart(messages: readonly SessionMessage[]): void {
    const texts = messages.map((message) => message.text);

    this.llm.restarts.push(texts);
    this.latest = texts.findLast((text) => FakeJudgeSession.KEY.test(text)) ?? this.latest;
  }

  public recent(): string {
    return "";
  }

  public async summarize(): Promise<SummaryOutcome> {
    return { ok: true, summary: "## Checked\nwhat the session did so far", usage: FakeJudgeSession.usage(10) };
  }

  public async runTools(hooks: ToolPhaseHooks): Promise<ToolPhaseOutcome> {
    this.answer = this.llm.answerTo(this.latest);

    const { name } = this.answer;
    const key = FakeJudgeSession.KEY.exec(this.latest)?.[1] ?? "verdict";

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
            input: { key: this.answer.key ?? key, value: labels },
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

  public async finalize<T>(_request: string, output: z.ZodType<T>): Promise<FinalizeOutcome<T>> {
    if (this.consolidation) {
      return { ok: true, value: output.parse(this.llm.consolidate(this.latest)), usage: [] };
    }

    throw new Error("a judge session has no final call");
  }

  private static usage(inputTokens: number): CallUsage {
    return { inputTokens, outputTokens: 10, cacheReadTokens: undefined, cacheWriteTokens: undefined };
  }
}
