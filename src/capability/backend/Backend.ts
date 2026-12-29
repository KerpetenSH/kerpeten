import { Inject } from "@asenajs/ioc";
import { Capability } from "@kerpetensh/harness-kit";
import type { ContextRequest } from "../../api/types/api.generated.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { BackendTimer } from "./BackendTimer.ts";
import { answerText, contextOf, shownAnswer } from "./backend-utils.ts";
import type { BackendAccess, BackendAnswer, ContextOutcome, SendAttempt, SendOutcome } from "./types/backend.ts";

@Capability({
  name: "backend",
  description:
    "Sends the record of a finished review to the Kerpeten backend the user set and reads the known findings of the project from it, with that backend's token. No model can reach it.",
})
export class Backend {
  public static readonly MAX_BODY_BYTES = 5_000_000;

  private static readonly RUNS = "/v1/runs";

  private static readonly CONTEXT = "/v1/context";

  private static readonly CREATED = 201;

  private static readonly OK = 200;

  private static readonly TOO_MANY = 429;

  private static readonly SERVER_ERROR = 500;

  @Inject(BackendTimer)
  private readonly timer!: BackendTimer;

  /** Sends the JSON text of a run record. It never throws for a backend that fails: the outcome says what happened. */
  public async sendRun(access: BackendAccess, record: string): Promise<SendOutcome> {
    const bytes = Buffer.byteLength(record, "utf8");

    if (bytes > Backend.MAX_BODY_BYTES) {
      return {
        ok: false,
        reason: `the record has ${bytes} bytes, more than the ${Backend.MAX_BODY_BYTES} a request may have`,
      };
    }

    let last = await this.attempt(access, record);

    for (const wait of this.timer.waitsMs) {
      if (last.ok || last.again !== true) break;

      await Bun.sleep(wait);

      last = await this.attempt(access, record);
    }

    return last.ok ? { ok: true, duplicate: last.duplicate } : { ok: false, reason: last.reason };
  }

  /** The known findings of the project of `request`. It is asked once and never throws for a backend that fails. */
  public async context(access: BackendAccess, request: ContextRequest): Promise<ContextOutcome> {
    const answer = await this.post(access, Backend.CONTEXT, JSON.stringify(request), this.timer.contextTimeoutMs);

    if (!answer.ok) return answer;

    if (answer.status !== Backend.OK) {
      return { ok: false, reason: shownAnswer(answerText(answer.status, answer.body), access.token) };
    }

    const read = contextOf(answer.body);

    return read.ok ? read : { ok: false, reason: shownAnswer(read.reason, access.token) };
  }

  private async attempt(access: BackendAccess, record: string): Promise<SendAttempt> {
    const answer = await this.post(access, Backend.RUNS, record, this.timer.timeoutMs);

    if (!answer.ok) return { ...answer, again: true };

    const { status, body } = answer;

    if (status === Backend.CREATED || status === Backend.OK) return { ok: true, duplicate: status === Backend.OK };

    return {
      ok: false,
      reason: shownAnswer(answerText(status, body), access.token),
      again: status === Backend.TOO_MANY || status >= Backend.SERVER_ERROR,
    };
  }

  private async post(access: BackendAccess, path: string, body: string, timeoutMs: number): Promise<BackendAnswer> {
    try {
      const response = await fetch(`${access.url.replace(/\/+$/, "")}${path}`, {
        method: "POST",
        headers: { authorization: `Bearer ${access.token}`, "content-type": "application/json" },
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });

      return { ok: true, status: response.status, body: await response.text() };
    } catch (error) {
      return { ok: false, reason: shownAnswer(`no answer: ${errorMessage(error)}`, access.token) };
    }
  }
}
