import { Inject } from "@asenajs/ioc";
import { Capability } from "@kerpetensh/harness-kit";
import { cut, errorMessage, terminalLine } from "../../text/text-utils.ts";
import { BackendTimer } from "./BackendTimer.ts";
import { problemBody } from "./schemas/backend-schema.ts";
import type { BackendAccess, SendAttempt, SendOutcome } from "./types/backend.ts";

@Capability({
  name: "backend",
  description:
    "Sends the record of a finished review to the Kerpeten backend the user set, with that backend's token. No model can reach it.",
})
export class Backend {
  public static readonly MAX_BODY_BYTES = 5_000_000;

  private static readonly RUNS = "/v1/runs";

  private static readonly CREATED = 201;

  private static readonly OK = 200;

  private static readonly TOO_MANY = 429;

  private static readonly SERVER_ERROR = 500;

  private static readonly MAX_ANSWER_CHARS = 1_000;

  private static readonly SHOWN_ERRORS = 5;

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

  private async attempt(access: BackendAccess, body: string): Promise<SendAttempt> {
    let response: Response;
    let text: string;

    try {
      response = await fetch(`${access.url.replace(/\/+$/, "")}${Backend.RUNS}`, {
        method: "POST",
        headers: { authorization: `Bearer ${access.token}`, "content-type": "application/json" },
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(this.timer.timeoutMs),
      });

      text = await response.text();
    } catch (error) {
      return { ok: false, reason: this.shown(access, `no answer: ${errorMessage(error)}`), again: true };
    }

    const { status } = response;

    if (status === Backend.CREATED || status === Backend.OK) return { ok: true, duplicate: status === Backend.OK };

    return {
      ok: false,
      reason: this.shown(access, `HTTP ${status}${this.problem(text)}`),
      again: status === Backend.TOO_MANY || status >= Backend.SERVER_ERROR,
    };
  }

  private problem(text: string): string {
    let value: unknown;

    try {
      value = JSON.parse(text);
    } catch {
      return "";
    }

    const parsed = problemBody.safeParse(value);

    if (!parsed.success) return "";

    const { code, detail, errors = [] } = parsed.data;
    const listed = errors.slice(0, Backend.SHOWN_ERRORS).map((error) => `${error.path} ${error.message}`);
    const more = errors.length > listed.length ? [`and ${errors.length - listed.length} more`] : [];
    const parts = [code, detail, [...listed, ...more].join("; ")].filter((part) => part !== undefined && part !== "");

    return parts.map((part) => `: ${part}`).join("");
  }

  private shown(access: BackendAccess, text: string): string {
    return terminalLine(cut(text.replaceAll(access.token, "[token]"), Backend.MAX_ANSWER_CHARS).text);
  }
}
