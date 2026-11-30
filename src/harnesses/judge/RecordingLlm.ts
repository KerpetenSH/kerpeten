import type { LlmToolResult, SessionInput } from "@kerpetensh/harness-kit";
import type { ProviderLlm } from "../types/harnesses.ts";
import { RecordingSession } from "./RecordingSession.ts";

/**
 * A model client that records what its latest session did. `onToolResult`, when given, sees the result of every tool
 * call of its sessions as the model gets it.
 */
export class RecordingLlm implements ProviderLlm {
  public readonly provider: ProviderLlm["provider"];
  public readonly model: string;
  private readonly inner: ProviderLlm;
  private readonly onToolResult: ((result: LlmToolResult) => void) | undefined;
  private latest: RecordingSession | undefined;

  public constructor(inner: ProviderLlm, onToolResult?: (result: LlmToolResult) => void) {
    this.inner = inner;
    this.provider = inner.provider;
    this.model = inner.model;
    this.onToolResult = onToolResult;
  }

  public start(input: SessionInput): RecordingSession {
    const session = new RecordingSession(this.inner.start(input), this.onToolResult);

    this.latest = session;

    return session;
  }

  public get started(): RecordingSession | undefined {
    return this.latest;
  }

  public takeStarted(): RecordingSession | undefined {
    const session = this.latest;

    this.latest = undefined;

    return session;
  }
}
