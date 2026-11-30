import type { z } from "zod";
import { shortLine, terminalLine } from "../../text/text-utils.ts";
import { gitlabFailure, gitlabSaid } from "./platform-utils.ts";
import { gitlabDraftSchema, gitlabWriteErrorSchema, gitlabWrittenNoteSchema } from "./schemas/gitlab-schema.ts";
import type {
  GitLabDraftResult,
  GitLabUnwritten,
  GitLabWriteError,
  GitLabWriteResult,
  GitLabWriteTarget,
  GitLabWrittenNote,
} from "./types/gitlab.ts";
import type { FailedWrite, PlatformExit, PlatformRead } from "./types/platform.ts";

/**
 * Says what an answer of `glab api` to a write means. It is the one place that tells the cases apart:
 *
 * - `written`: glab ended with 0 and, where GitLab answers with what it made, printed it with its id.
 * - `unplaced`, for a draft note only: GitLab made the draft and answered it with `line_code` null, which is its sign
 *   that it could not find the place the draft was sent with. GitLab answers such a draft like any other, without an
 *   error, so the sign is in the answer and in no status.
 * - `denied`: GitLab answered HTTP 403 or 404: the account may not do this, or what the write is for is not there.
 *   Nothing was written.
 * - `rejected`: GitLab wrote nothing for sure, for another reason: it answered with another status from 400 to 499,
 *   which is a request it refused, among them 401 for a sign-in it does not accept and 429 for too many requests.
 * - `unknown`: every other case. The call was stopped at its time or output limit, glab ended without an error and
 *   its answer does not hold what was expected, GitLab answered with a server error, or glab ended with an error and
 *   named no status, as it does when the connection breaks, which can be after GitLab took the request.
 *
 * `failure` makes the message of a failed write from the last three: it starts with `not written:` when GitLab wrote
 * nothing for sure, and with `it is not known whether GitLab wrote it:` when that is not known.
 *
 * glab prints the body of an error on stdout and one line on stderr that ends with `(HTTP <status>)`. For some server
 * errors it prints the bare status in both places and names no `HTTP`. So the status is taken from the `(HTTP ...)`
 * of the line first, then from a status that starts the message of the body, the body itself or the line.
 *
 * GitLab's own text is kept in every reason; it is outside data, so it is brought to one line without control
 * characters and cut to `MAX_TEXT` characters.
 */
export class GitLabWriteAnswer {
  public static readonly MAX_TEXT = 500;

  private static readonly FORBIDDEN = 403;

  private static readonly NOT_FOUND = 404;

  private static readonly TOO_MANY = 429;

  private static readonly FIRST_REFUSED = 400;

  private static readonly LAST_REFUSED = 499;

  private static readonly NAMED_STATUS = /\(HTTP ([0-9]{3})\)/;

  private static readonly LEADING_STATUS = /^(?:glab: )?([1-5][0-9]{2})(?![0-9])/;

  private static readonly MS_PER_SECOND = 1000;

  private static readonly AGAIN = "run again: what is already written is not written a second time";

  /** What the answer `read` of glab means for a write that makes or changes a note of the merge request `target`. */
  public static note(read: PlatformRead, target: GitLabWriteTarget): GitLabWriteResult<GitLabWrittenNote> {
    return GitLabWriteAnswer.of(read, target, gitlabWrittenNoteSchema);
  }

  /** What the answer `read` of glab means for a write that makes a draft note with a place in the diff. */
  public static draft(read: PlatformRead, target: GitLabWriteTarget): GitLabDraftResult {
    const result = GitLabWriteAnswer.of(read, target, gitlabDraftSchema);

    if (result.kind !== "written" || result.answer.line_code !== null) return result;

    return { kind: "unplaced", draft: result.answer.id };
  }

  /** What the answer `read` of glab means for a write GitLab answers with nothing: a draft deleted, drafts published. */
  public static done(read: PlatformRead, target: GitLabWriteTarget): GitLabWriteResult<undefined> {
    return GitLabWriteAnswer.unwritten(read, target) ?? { kind: "written", answer: undefined };
  }

  /**
   * The failed write that `unwritten` is: its message starts with `not written:` when GitLab wrote nothing for sure,
   * and says that it is not known, and to run again, when it is not.
   */
  public static failure(unwritten: GitLabUnwritten): FailedWrite {
    if (unwritten.kind !== "unknown") return { kind: "failed", message: `not written: ${unwritten.reason}` };

    return {
      kind: "failed",
      message: `it is not known whether GitLab wrote it: ${unwritten.reason}; ${GitLabWriteAnswer.AGAIN}`,
    };
  }

  /** What the answer `read` means for a write GitLab answers with what it made, which `schema` reads. */
  private static of<T>(read: PlatformRead, target: GitLabWriteTarget, schema: z.ZodType<T>): GitLabWriteResult<T> {
    const unwritten = GitLabWriteAnswer.unwritten(read, target);

    if (unwritten !== undefined) return unwritten;

    const written = schema.safeParse(GitLabWriteAnswer.json(read));

    if (written.success) return { kind: "written", answer: written.data };

    return {
      kind: "unknown",
      reason: "glab ended without an error, but its answer does not name what GitLab made",
    };
  }

  /** What a call that did not end with 0 means, or `undefined` for one that did. */
  private static unwritten(read: PlatformRead, target: GitLabWriteTarget): GitLabUnwritten | undefined {
    if (read.kind === "timed_out") {
      return {
        kind: "unknown",
        reason: `glab did not finish within ${read.ms / GitLabWriteAnswer.MS_PER_SECOND} seconds`,
      };
    }

    if (read.kind === "too_large") return { kind: "unknown", reason: `glab printed more than ${read.bytes} bytes` };

    return read.exitCode === 0 ? undefined : GitLabWriteAnswer.refusal(read, target);
  }

  /** What a write glab ended with an error for means. */
  private static refusal(read: PlatformExit, target: GitLabWriteTarget): GitLabUnwritten {
    const { project, number } = target;
    const parsed = gitlabWriteErrorSchema.safeParse(GitLabWriteAnswer.json(read));
    const message = GitLabWriteAnswer.message(parsed.success ? parsed.data : undefined);
    const stderr = gitlabSaid(read);
    const status = GitLabWriteAnswer.status(stderr, message, read.stdout.toString("utf8"));
    const said = shortLine(terminalLine(message ?? stderr), GitLabWriteAnswer.MAX_TEXT);
    const failure = gitlabFailure(read, number, project);
    const account = `the account glab is signed in to ${project.host} with`;

    if (failure.kind === "signed_out") return { kind: "rejected", reason: failure.message };

    if (status === GitLabWriteAnswer.NOT_FOUND) {
      return {
        kind: "denied",
        reason: `GitLab did not find what the write is for (HTTP 404): merge request ${number}, the comment or the draft was removed, or ${account} may not write to ${project.path}`,
      };
    }

    if (status === GitLabWriteAnswer.FORBIDDEN) {
      return { kind: "denied", reason: `GitLab does not let ${account} do this (HTTP 403): ${said}` };
    }

    if (status === GitLabWriteAnswer.TOO_MANY) {
      return {
        kind: "rejected",
        reason: `GitLab takes no more requests from ${account} for now (HTTP 429): wait a minute and run again; what is already written is not written a second time`,
      };
    }

    if (status !== undefined && status >= GitLabWriteAnswer.FIRST_REFUSED && status <= GitLabWriteAnswer.LAST_REFUSED) {
      return { kind: "rejected", reason: `GitLab refused the request (HTTP ${status}): ${said}` };
    }

    return {
      kind: "unknown",
      reason: `glab api failed (exit ${read.exitCode}): ${said === "" ? "it gave no error text" : said}`,
    };
  }

  /** The `message` of an error body as text: the text itself, or the object as JSON. */
  private static message(body: GitLabWriteError | undefined): string | undefined {
    const message = body?.message;

    if (message === undefined) return undefined;

    const text = typeof message === "string" ? message : JSON.stringify(message);

    return text.trim() === "" ? undefined : text;
  }

  /**
   * The HTTP status of an answer glab gave an error for, or `undefined` when it names none: the one in `(HTTP ...)`
   * on the line of stderr, else the one that starts the message of the body, the body or the line.
   */
  private static status(stderr: string, message: string | undefined, stdout: string): number | undefined {
    const named =
      GitLabWriteAnswer.NAMED_STATUS.exec(stderr)?.[1] ??
      GitLabWriteAnswer.LEADING_STATUS.exec(message ?? "")?.[1] ??
      GitLabWriteAnswer.LEADING_STATUS.exec(stdout.trim())?.[1] ??
      GitLabWriteAnswer.LEADING_STATUS.exec(stderr)?.[1];

    return named === undefined ? undefined : Number(named);
  }

  private static json(read: PlatformRead): unknown {
    try {
      return JSON.parse(read.stdout.toString("utf8"));
    } catch {
      return undefined;
    }
  }
}
