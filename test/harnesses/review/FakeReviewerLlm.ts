import type { LlmSession, SessionInput } from "@kerpetensh/harness-kit";
import type { ProviderLlm } from "../../../src/harnesses/types/harnesses.ts";
import type { FakeReviewerAnswer } from "../types/harnesses.ts";
import { FakeReviewerSession } from "./FakeReviewerSession.ts";

/**
 * A reviewer model whose sessions answer by the context they get, so sessions that run at the same time get the answer
 * meant for them. It records every context and how many sessions ran at once.
 */
export class FakeReviewerLlm implements ProviderLlm {
  public readonly provider: ProviderLlm["provider"] = "openai";
  public readonly model = "reviewer-model";
  public readonly contexts: string[] = [];
  public readonly toolOutputs: unknown[] = [];
  public maxRunning = 0;
  private readonly answer: (context: string) => FakeReviewerAnswer;
  private running = 0;

  public constructor(answer: (context: string) => FakeReviewerAnswer) {
    this.answer = answer;
  }

  /** The number of the part a context is of, from its part note, or 1 for a context without one. */
  public static partOf(context: string): number {
    return Number(/This is part (\d+) of \d+/.exec(context)?.[1] ?? "1");
  }

  public start(input: SessionInput): LlmSession {
    this.contexts.push(input.context);

    return new FakeReviewerSession(this, this.answer(input.context));
  }

  public enter(): void {
    this.running++;
    this.maxRunning = Math.max(this.maxRunning, this.running);
  }

  public leave(): void {
    this.running--;
  }
}
