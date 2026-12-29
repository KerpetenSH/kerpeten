import { Inject } from "@asenajs/ioc";
import { Capability } from "@kerpetensh/harness-kit";
import type { z } from "zod";
import type { ContextRequest, RunRecord } from "../../api/types/api.generated.ts";
import { errorMessage } from "../../text/text-utils.ts";
import type { PlatformProject } from "../platform/types/platform.ts";
import { BackendTimer } from "./BackendTimer.ts";
import { answerOf, answerText, shownAnswer } from "./backend-utils.ts";
import {
  centralAnswer,
  contextAnswer,
  pendingAnswer,
  runAnswer,
  skillAnswer,
  skillFileAnswer,
} from "./schemas/backend-schema.ts";
import type {
  AnswerOf,
  BackendAccess,
  BackendAnswer,
  BackendRequest,
  CentralSettings,
  ContextOutcome,
  FailedAnswer,
  GivenAnswer,
  PendingMergeRequest,
  PendingOutcome,
  SendOutcome,
  SkillFileText,
  SkillText,
} from "./types/backend.ts";

@Capability({
  name: "backend",
  description:
    "Talks to the Kerpeten backend the user set, with that backend's token: sends the records of finished reviews and of merge requests that ended, and reads the settings, rules and skills of the organization, the known findings of the project, a stored run and the merge requests that still need a record. A model reaches it only to read a listed skill.",
})
export class Backend {
  public static readonly MAX_BODY_BYTES = 5_000_000;

  private static readonly RUNS = "/v1/runs";

  private static readonly CONTEXT = "/v1/context";

  private static readonly CLOSINGS = "/v1/closings";

  private static readonly PENDING = "/v1/pending-closings";

  private static readonly BUNDLE = "/v1/review-bundle";

  private static readonly SKILLS = "/v1/skills";

  private static readonly CREATED = 201;

  private static readonly OK = 200;

  private static readonly TOO_MANY = 429;

  private static readonly SERVER_ERROR = 500;

  @Inject(BackendTimer)
  private readonly timer!: BackendTimer;

  /** Sends the JSON text of a run record. It never throws for a backend that fails: the outcome says what happened. */
  public sendRun(access: BackendAccess, record: string): Promise<SendOutcome> {
    return this.send(access, Backend.RUNS, record);
  }

  /** The record of a stored run, as it was sent. */
  public async run(access: BackendAccess, id: string): Promise<AnswerOf<RunRecord>> {
    const answer = await this.tried(access, { method: "GET", path: `${Backend.RUNS}/${id}` });

    return this.read(access, answer, runAnswer, "run record");
  }

  /** Sends the JSON text of a closing record, as `sendRun` does. */
  public sendClosing(access: BackendAccess, record: string): Promise<SendOutcome> {
    return this.send(access, Backend.CLOSINGS, record);
  }

  /** The known findings of the project of `request`. It never throws for a backend that fails. */
  public async context(access: BackendAccess, request: ContextRequest): Promise<ContextOutcome> {
    const answer = await this.tried(access, { method: "POST", path: Backend.CONTEXT, body: JSON.stringify(request) });
    const read = this.read(access, answer, contextAnswer, "list of known findings");

    return read.ok ? { ok: true, ...read.value } : read;
  }

  /** What the organization sets for the project; a project the backend does not know gets the organization's own. */
  public async central(access: BackendAccess, project: PlatformProject): Promise<AnswerOf<CentralSettings>> {
    const { kind, host, id } = project;
    const asked = { platform_kind: kind, platform_host: host, external_project_id: id };
    const answer = await this.tried(access, { method: "POST", path: Backend.BUNDLE, body: JSON.stringify(asked) });

    return this.read(access, answer, centralAnswer, "settings of an organization");
  }

  public async skill(access: BackendAccess, id: string): Promise<AnswerOf<SkillText>> {
    const answer = await this.tried(access, { method: "GET", path: `${Backend.SKILLS}/${id}` });

    return this.read(access, answer, skillAnswer, "skill");
  }

  public async skillFile(access: BackendAccess, id: string, path: string): Promise<AnswerOf<SkillFileText>> {
    const encoded = path.split("/").map(encodeURIComponent).join("/");
    const answer = await this.tried(access, { method: "GET", path: `${Backend.SKILLS}/${id}/files/${encoded}` });

    return this.read(access, answer, skillFileAnswer, "file of a skill");
  }

  /** Every merge request of `project` that still needs a closing record, page by page. */
  public async pending(access: BackendAccess, project: PlatformProject): Promise<PendingOutcome> {
    const items = new Map<number, PendingMergeRequest>();
    const seen = new Set<string>();
    let cursor: string | undefined;

    for (;;) {
      const query = new URLSearchParams({
        platform_kind: project.kind,
        platform_host: project.host,
        project_id: project.id,
        ...(cursor === undefined ? {} : { cursor }),
      });

      const answer = await this.tried(access, { method: "GET", path: `${Backend.PENDING}?${query}` });
      const page = this.read(access, answer, pendingAnswer, "list of merge requests");

      if (!page.ok) return page;

      for (const item of page.value.items) items.set(item.identity.mr, { mr: item.identity.mr, posted: item.posted });

      cursor = page.value.next_cursor;

      if (cursor === undefined) return { ok: true, items: [...items.values()] };

      if (seen.has(cursor)) return { ok: false, reason: "the list of merge requests names the same next page twice" };

      seen.add(cursor);
    }
  }

  private async send(access: BackendAccess, path: string, record: string): Promise<SendOutcome> {
    const bytes = Buffer.byteLength(record, "utf8");

    if (bytes > Backend.MAX_BODY_BYTES) {
      return {
        ok: false,
        reason: `the record has ${bytes} bytes, more than the ${Backend.MAX_BODY_BYTES} a request may have`,
      };
    }

    const answer = await this.tried(access, { method: "POST", path, body: record });

    if (!answer.ok) return answer;

    if (answer.status === Backend.CREATED) return { ok: true, duplicate: false };

    return answer.status === Backend.OK ? { ok: true, duplicate: true } : this.refused(access, answer);
  }

  private read<T>(access: BackendAccess, answer: BackendAnswer, schema: z.ZodType<T>, what: string): AnswerOf<T> {
    if (!answer.ok) return answer;
    if (answer.status !== Backend.OK) return this.refused(access, answer);

    const read = answerOf(answer.body, schema, what);

    return read.ok ? read : { ok: false, reason: shownAnswer(read.reason, access.token) };
  }

  private refused(access: BackendAccess, answer: GivenAnswer): FailedAnswer {
    return { ok: false, reason: shownAnswer(answerText(answer.status, answer.body), access.token) };
  }

  /** Asks again after no answer, 429 and 5xx, with a longer wait each time. */
  private async tried(access: BackendAccess, request: BackendRequest): Promise<BackendAnswer> {
    let last = await this.ask(access, request);

    for (const wait of this.timer.waitsMs) {
      if (last.ok && last.status !== Backend.TOO_MANY && last.status < Backend.SERVER_ERROR) break;

      await Bun.sleep(wait);

      last = await this.ask(access, request);
    }

    return last;
  }

  private async ask(access: BackendAccess, request: BackendRequest): Promise<BackendAnswer> {
    const { method, path, body } = request;

    try {
      const response = await fetch(`${access.url.replace(/\/+$/, "")}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${access.token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(body === undefined ? {} : { body }),
        redirect: "manual",
        signal: AbortSignal.timeout(this.timer.timeoutMs),
      });

      return { ok: true, status: response.status, body: await response.text() };
    } catch (error) {
      return { ok: false, reason: shownAnswer(`no answer: ${errorMessage(error)}`, access.token) };
    }
  }
}
