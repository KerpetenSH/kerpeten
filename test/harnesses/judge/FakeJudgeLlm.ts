import type { LlmSession, SessionInput } from "@kerpetensh/harness-kit";
import type { ProviderLlm } from "../../../src/harnesses/types/harnesses.ts";
import type { ConsolidateHandler, FakeJudgeAnswer } from "../types/harnesses.ts";
import { FakeJudgeSession } from "./FakeJudgeSession.ts";

export class FakeJudgeLlm implements ProviderLlm {
  public readonly provider: ProviderLlm["provider"];
  public readonly model: string;
  public readonly events: string[] = [];
  public readonly contexts: string[] = [];
  public readonly restarts: (readonly string[])[] = [];
  public readonly toolOutputs: unknown[] = [];
  public maxRunning = 0;
  private readonly answer: (context: string) => FakeJudgeAnswer;
  private readonly mergeHandler: ConsolidateHandler | undefined;
  private running = 0;

  public constructor(
    answer: (context: string) => FakeJudgeAnswer,
    provider: ProviderLlm["provider"] = "openai",
    model = "judge-model",
    consolidate?: ConsolidateHandler,
  ) {
    this.answer = answer;
    this.provider = provider;
    this.model = model;
    this.mergeHandler = consolidate;
  }

  public static titleOf(context: string): string {
    return /^title: (.*)$/m.exec(context)?.[1] ?? "";
  }

  public start(input: SessionInput): LlmSession {
    if (input.tools.length === 0) {
      return new FakeJudgeSession(this, -1, input.context, true);
    }

    this.contexts.push(input.context);

    return new FakeJudgeSession(this, this.contexts.length - 1, input.context, false);
  }

  public consolidate(context: string) {
    return this.mergeHandler === undefined ? { groups: [] } : this.mergeHandler(context);
  }

  /** The answer to the finding that `message` gives. */
  public answerTo(message: string): FakeJudgeAnswer {
    return this.answer(message);
  }

  public enter(name: string): void {
    this.events.push(`start ${name}`);
    this.running++;
    this.maxRunning = Math.max(this.maxRunning, this.running);
  }

  public leave(name: string): void {
    this.events.push(`end ${name}`);
    this.running--;
  }
}
