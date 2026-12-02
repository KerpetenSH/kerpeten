import type { z } from "zod";
import { shortLine, terminalLine } from "../../text/text-utils.ts";
import { CommentRef } from "./CommentRef.ts";
import { GitHubWriteAnswer } from "./GitHubWriteAnswer.ts";
import { GitLabWriteAnswer } from "./GitLabWriteAnswer.ts";
import { PlatformError } from "./PlatformError.ts";
import { PlatformWords } from "./PlatformWords.ts";
import type { RemoteProject } from "./RemoteProject.ts";
import { githubWriteErrorSchema, githubWrittenSchema } from "./schemas/github-schema.ts";
import { gitlabDraftSchema, gitlabWriteErrorSchema, gitlabWrittenNoteSchema } from "./schemas/gitlab-schema.ts";
import type { GitHubWriteError, GitHubWriteResult } from "./types/github.ts";
import type {
  GitLabDraftResult,
  GitLabUnwritten,
  GitLabWriteError,
  GitLabWriteResult,
  GitLabWriteTarget,
  GitLabWrittenNote,
} from "./types/gitlab.ts";
import type { FailedWrite, PlatformExit, PlatformKind, PlatformRead, PlatformStop } from "./types/platform.ts";

const MS_PER_SECOND = 1000;

const GH_NOT_SIGNED_IN_EXIT = 4;

const GLAB_ERROR_TITLE = /^ERROR /;

/**
 * Why a call of gh failed. gh ends with 4 when it is signed in to no host; a host it is not signed in to, beside
 * others it is, gets the request without a sign-in, which GitHub answers with 401 or, for a repository that is not
 * public, with 404.
 */
export function githubFailure(result: PlatformExit, number: number, project: RemoteProject): PlatformError {
  const stderr = terminalLine(result.stderr);

  if (result.exitCode === GH_NOT_SIGNED_IN_EXIT || stderr.includes("HTTP 401")) {
    return new PlatformError(
      "signed_out",
      `gh is not signed in to ${project.host}: run \`gh auth login --hostname ${project.host}\` and run again`,
    );
  }

  if (stderr.includes("HTTP 404")) {
    return new PlatformError(
      "not_found",
      `pull request ${number} was not found in ${project.name}, the repository of the origin remote: check the number, and that gh is signed in to ${project.host} with an account that can read the repository; a pull request of another repository, such as the one a fork was made from, is not read`,
    );
  }

  return new PlatformError(
    "failed",
    `gh api failed (exit ${result.exitCode}): ${stderr === "" ? "it gave no error text" : stderr}`,
  );
}

/** What a call that was stopped at a limit says, after the name of what was asked for. */
export function githubStopped(read: PlatformStop): string {
  if (read.kind === "too_large") return `gh printed more than ${read.bytes} bytes, and the read stopped there`;

  return `gh did not finish within ${read.ms / MS_PER_SECOND} seconds, and the read stopped there`;
}

/**
 * Why a call of glab failed. glab sends the request without a sign-in to a host it is not signed in to, and keeps
 * a token of the environment from a host it does not know; GitLab answers that with 401, or with 404 for a project
 * that is not public.
 */
export function gitlabFailure(result: PlatformExit, number: number, project: RemoteProject): PlatformError {
  const stderr = gitlabSaid(result);
  const signIn = `\`glab auth login --hostname ${project.host}\``;

  if (stderr.includes("HTTP 401")) {
    return new PlatformError(
      "signed_out",
      `GitLab at ${project.host} did not accept the sign-in of glab (HTTP 401): run ${signIn}, or correct the token in GITLAB_TOKEN when that variable is set, and run again`,
    );
  }

  if (stderr.includes("HTTP 404")) {
    return new PlatformError(
      "not_found",
      `merge request ${number} was not found in ${project.name}, the project of the origin remote: check the number; GitLab gives the same answer for a private project that glab cannot read, so check too that glab is signed in to ${project.host} (${signIn}) with an account that can read the project; a merge request of another project, such as the one a fork was made from, is not read`,
    );
  }

  return new PlatformError(
    "failed",
    `glab api failed (exit ${result.exitCode}): ${stderr === "" ? "it gave no error text" : stderr}`,
  );
}

/** What glab wrote to stderr for a call that ended, on one line that is safe for a terminal, without its error title. */
export function gitlabSaid(result: PlatformExit): string {
  return terminalLine(result.stderr).replace(GLAB_ERROR_TITLE, "");
}

/** What a call that was stopped at a limit says, after the name of what was asked for. */
export function gitlabStopped(read: PlatformStop): string {
  if (read.kind === "too_large") return `glab printed more than ${read.bytes} bytes, and the read stopped there`;

  return `glab did not finish within ${read.ms / MS_PER_SECOND} seconds, and the read stopped there`;
}

/** The words of the platform `kind`. */
export function platformWords(kind: PlatformKind): PlatformWords {
  return PlatformWords.ALL[kind];
}

/** The comment reference that `text` is; text that is none throws a `RangeError`. */
export function parseCommentRef(text: string): CommentRef {
  const match = text.length > CommentRef.MAX_LENGTH ? null : CommentRef.FORM.exec(text);
  const [, platform = "", kind = "", id = ""] = match ?? [];
  const known = CommentRef.PLATFORMS.find((candidate) => candidate === platform);
  const found = known === undefined ? undefined : CommentRef.KINDS[known].find((candidate) => candidate === kind);

  if (known === undefined || found === undefined) {
    throw new RangeError(`not a comment reference: ${JSON.stringify(text.slice(0, CommentRef.SHOWN_CHARS))}`);
  }

  return new CommentRef(known, found, id);
}

/** What the answer `read` of glab means for a write that makes or changes a note of the merge request `target`. */
export function gitlabNoteAnswer(read: PlatformRead, target: GitLabWriteTarget): GitLabWriteResult<GitLabWrittenNote> {
  return gitlabWriteAnswer(read, target, gitlabWrittenNoteSchema);
}

/** What the answer `read` of glab means for a write that makes a draft note with a place in the diff. */
export function gitlabDraftAnswer(read: PlatformRead, target: GitLabWriteTarget): GitLabDraftResult {
  const result = gitlabWriteAnswer(read, target, gitlabDraftSchema);

  if (result.kind !== "written" || result.answer.line_code !== null) return result;

  return { kind: "unplaced", draft: result.answer.id };
}

/** What the answer `read` of glab means for a write GitLab answers with nothing: a draft deleted, drafts published. */
export function gitlabDoneAnswer(read: PlatformRead, target: GitLabWriteTarget): GitLabWriteResult<undefined> {
  return gitlabUnwritten(read, target) ?? { kind: "written", answer: undefined };
}

/**
 * The failed write that `unwritten` is: its message starts with `not written:` when GitLab wrote nothing for sure,
 * and says that it is not known, and to run again, when it is not.
 */
export function gitlabFailedWrite(unwritten: GitLabUnwritten): FailedWrite {
  if (unwritten.kind !== "unknown") return { kind: "failed", message: `not written: ${unwritten.reason}` };

  return {
    kind: "failed",
    message: `it is not known whether GitLab wrote it: ${unwritten.reason}; ${GitLabWriteAnswer.AGAIN}`,
  };
}

/** What the answer `read` means for a write GitLab answers with what it made, which `schema` reads. */
function gitlabWriteAnswer<T>(
  read: PlatformRead,
  target: GitLabWriteTarget,
  schema: z.ZodType<T>,
): GitLabWriteResult<T> {
  const unwritten = gitlabUnwritten(read, target);

  if (unwritten !== undefined) return unwritten;

  const written = schema.safeParse(answerJson(read));

  if (written.success) return { kind: "written", answer: written.data };

  return {
    kind: "unknown",
    reason: "glab ended without an error, but its answer does not name what GitLab made",
  };
}

/** What a call that did not end with 0 means, or `undefined` for one that did. */
function gitlabUnwritten(read: PlatformRead, target: GitLabWriteTarget): GitLabUnwritten | undefined {
  if (read.kind === "timed_out") {
    return {
      kind: "unknown",
      reason: `glab did not finish within ${read.ms / GitLabWriteAnswer.MS_PER_SECOND} seconds`,
    };
  }

  if (read.kind === "too_large") return { kind: "unknown", reason: `glab printed more than ${read.bytes} bytes` };

  return read.exitCode === 0 ? undefined : gitlabRefusal(read, target);
}

/** What a write glab ended with an error for means. */
function gitlabRefusal(read: PlatformExit, target: GitLabWriteTarget): GitLabUnwritten {
  const { project, number } = target;
  const parsed = gitlabWriteErrorSchema.safeParse(answerJson(read));
  const message = gitlabErrorMessage(parsed.success ? parsed.data : undefined);
  const stderr = gitlabSaid(read);
  const status = gitlabWriteStatus(stderr, message, read.stdout.toString("utf8"));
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
function gitlabErrorMessage(body: GitLabWriteError | undefined): string | undefined {
  const message = body?.message;

  if (message === undefined) return undefined;

  const text = typeof message === "string" ? message : JSON.stringify(message);

  return text.trim() === "" ? undefined : text;
}

/**
 * The HTTP status of an answer glab gave an error for, or `undefined` when it names none: the one in `(HTTP ...)`
 * on the line of stderr, else the one that starts the message of the body, the body or the line.
 */
function gitlabWriteStatus(stderr: string, message: string | undefined, stdout: string): number | undefined {
  const named =
    GitLabWriteAnswer.NAMED_STATUS.exec(stderr)?.[1] ??
    GitLabWriteAnswer.LEADING_STATUS.exec(message ?? "")?.[1] ??
    GitLabWriteAnswer.LEADING_STATUS.exec(stdout.trim())?.[1] ??
    GitLabWriteAnswer.LEADING_STATUS.exec(stderr)?.[1];

  return named === undefined ? undefined : Number(named);
}

function answerJson(read: PlatformRead): unknown {
  try {
    return JSON.parse(read.stdout.toString("utf8"));
  } catch {
    return undefined;
  }
}

/** What the answer `read` of gh to a write for pull request `number` of `project` means. */
export function githubWriteAnswer(read: PlatformRead, number: number, project: RemoteProject): GitHubWriteResult {
  if (read.kind === "timed_out") {
    return githubUnknownWrite(`gh did not finish within ${read.ms / GitHubWriteAnswer.MS_PER_SECOND} seconds`);
  }

  if (read.kind === "too_large") return githubUnknownWrite(`gh printed more than ${read.bytes} bytes`);

  if (read.exitCode === 0) {
    const written = githubWrittenSchema.safeParse(answerJson(read));

    return written.success
      ? { kind: "written", id: written.data.id }
      : githubUnknownWrite("gh ended without an error, but its answer does not name what GitHub made");
  }

  const parsed = githubWriteErrorSchema.safeParse(answerJson(read));
  const body = parsed.success ? parsed.data : undefined;
  const stderr = terminalLine(read.stderr);
  const status = githubWriteStatus(body, stderr);
  const errors = githubErrorTexts(body?.errors);
  const texts = [body?.message, ...errors].filter((text) => text !== undefined && text.trim() !== "");
  const said = shortLine(terminalLine(texts.length === 0 ? stderr : texts.join(": ")), GitHubWriteAnswer.MAX_TEXT);
  const failure = githubFailure(read, number, project);

  if (failure.kind === "signed_out") return { kind: "failed", message: `not written: ${failure.message}` };

  if (status === GitHubWriteAnswer.INVALID) return githubInvalidWrite(errors, said);

  if (failure.kind === "not_found") {
    return {
      kind: "denied",
      message: `not written: GitHub did not find what the write is for (HTTP 404): pull request ${number} or the comment was removed, or the account gh is signed in to ${project.host} with may not write to ${project.path}`,
    };
  }

  if (status === GitHubWriteAnswer.FORBIDDEN && !GitHubWriteAnswer.LIMITED.test(said)) {
    return {
      kind: "denied",
      message: `not written: GitHub does not let the account gh is signed in to ${project.host} with do this (HTTP 403): ${said}`,
    };
  }

  if (status !== undefined && status >= GitHubWriteAnswer.FIRST_REFUSED && status <= GitHubWriteAnswer.LAST_REFUSED) {
    return { kind: "failed", message: `not written: ${failure.message}` };
  }

  return githubUnknownWrite(failure.message);
}

/**
 * What a request GitHub refused with HTTP 422 means: `invalid` when every entry of its errors names a place that
 * cannot be found, a failed write with what to do when it is a known block, and a failed write with GitHub's text
 * for any other.
 */
function githubInvalidWrite(errors: readonly string[], said: string): GitHubWriteResult {
  const places = errors.every((entry) => GitHubWriteAnswer.PLACES.some((place) => place.test(entry.trim())));

  if (errors.length > 0 && places) return { kind: "invalid", reason: said };

  const block = GitHubWriteAnswer.BLOCKS.find((candidate) => candidate.answer.test(said));

  return {
    kind: "failed",
    message:
      block === undefined
        ? `not written: GitHub refused the request as invalid (HTTP 422): ${said}`
        : `not written: ${block.advice} (GitHub answered: ${said})`,
  };
}

/**
 * The HTTP status of an answer gh gave an error for, or `undefined` when it names none. gh prints the body of the
 * error on stdout and one line with the status on stderr; the status is taken from the line, and from the body when
 * the line has none.
 */
function githubWriteStatus(body: GitHubWriteError | undefined, stderr: string): number | undefined {
  const named = GitHubWriteAnswer.STATUS.exec(stderr)?.[1] ?? body?.status;
  const status = Number(named);

  return named === undefined || !Number.isSafeInteger(status) ? undefined : status;
}

function githubUnknownWrite(reason: string): GitHubWriteResult {
  return {
    kind: "failed",
    message: `it is not known whether GitHub wrote it: ${reason}; ${GitHubWriteAnswer.AGAIN}`,
  };
}

/** The texts of the `errors` of an error body: a list of texts or of objects with a `message`, or one text. */
function githubErrorTexts(errors: unknown): string[] {
  const list = Array.isArray(errors) ? errors : [errors];

  return list.flatMap((entry: unknown) => {
    if (typeof entry === "string") return [entry];

    if (typeof entry !== "object" || entry === null) return [];

    return "message" in entry && typeof entry.message === "string" ? [entry.message] : [JSON.stringify(entry)];
  });
}
