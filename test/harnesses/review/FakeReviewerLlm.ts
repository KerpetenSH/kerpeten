import type { LlmSession, SessionInput } from "@kerpetensh/harness-kit";
import type { ProviderLlm } from "../../../src/harnesses/types/harnesses.ts";
import type { FakeReviewerAnswer } from "../types/harnesses.ts";
import { FakeReviewerSession } from "./FakeReviewerSession.ts";

export class FakeReviewerLlm implements ProviderLlm {
  public readonly provider: ProviderLlm["provider"] = "openai";
  public readonly model = "reviewer-model";
  public readonly messages: string[] = [];
  public readonly contexts: string[] = [];
  public readonly restarts: (readonly string[])[] = [];
  public readonly toolOutputs: unknown[] = [];
  public maxRunning = 0;
  private readonly answer: (context: string) => FakeReviewerAnswer;
  private readonly refusesStart: (context: string) => boolean;
  private running = 0;

  public constructor(
    answer: (context: string) => FakeReviewerAnswer,
    refusesStart: (context: string) => boolean = () => false,
  ) {
    this.answer = answer;
    this.refusesStart = refusesStart;
  }

  public static partOf(context: string): number {
    return Number(/(?:This is|Review) part (\d+) of \d+/.exec(context)?.[1] ?? "1");
  }

  /** `contexts` holds, for each session, its context and every message it was sent after it. */
  public start(input: SessionInput): LlmSession {
    if (this.refusesStart(input.context)) throw new Error("the reviewer session could not start");

    this.contexts.push(input.context);

    return new FakeReviewerSession(this, this.contexts.length - 1, input.context);
  }

  /** The answer to a part of the diff: the one for its message when that names its part, else for the whole input. */
  public answerTo(input: string, message: string): FakeReviewerAnswer {
    return this.answer(FakeReviewerSession.PART.test(message) ? message : input);
  }

  public enter(): void {
    this.running++;
    this.maxRunning = Math.max(this.maxRunning, this.running);
  }

  public leave(): void {
    this.running--;
  }
}
