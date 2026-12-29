export type PlatformKind = "github" | "gitlab";

export type MergeRequestState = "open" | "closed" | "merged";

/** `baseSha` is a commit of the target branch, never the merge base. The title and the description are outside data. */
export interface MergeRequest {
  readonly kind: PlatformKind;
  readonly host: string;
  readonly projectId: string;
  readonly number: number;
  readonly title: string;
  readonly description: string;
  readonly state: MergeRequestState;
  readonly headSha: string;
  readonly baseSha: string;
  readonly baseRef: string;
  /** When it was merged or closed; null while it is open. */
  readonly closedAt: string | null;
}

/** The project of the origin remote as the platform names it, whatever the project is called now. */
export interface PlatformProject {
  readonly kind: PlatformKind;
  readonly host: string;
  readonly id: string;
}

/** `no_commit`: the platform does not have the commit. `missing`: the commit has no such file. */
export type PlatformFile =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "no_commit" };

/** What is read of a merge request that ended. A read that fails throws a `PlatformError`. */
export interface PlatformClosing {
  project(): Promise<PlatformProject>;
  /** The ids of the comments that start a thread marked as resolved. */
  resolved(number: number): Promise<PlatformList<string>>;
  file(path: string, sha: string): Promise<PlatformFile>;
}

export type PlatformCommentKind = "line" | "general";

export type PlatformSide = "old" | "new";

export interface PlatformLines {
  readonly start: number;
  readonly end: number;
}

/**
 * `commit` is the head of the diff the comment was written on, and `lines` count in the file of `side`. The author and
 * the body are outside data. `thumbsDown` is the count of 👎 when the list of comments gives it.
 */
export interface PlatformComment {
  readonly id: string;
  readonly ref: string;
  readonly kind: PlatformCommentKind;
  readonly author: string | null;
  readonly body: string;
  readonly file: string | null;
  readonly lines: PlatformLines | null;
  readonly side: PlatformSide | null;
  readonly commit: string | null;
  readonly replyTo: string | null;
  readonly createdAt: string | null;
  readonly thumbsDown?: number;
}

export interface PlatformComments {
  readonly comments: readonly PlatformComment[];
  readonly complete: boolean;
  readonly problems: readonly string[];
}

export interface PlatformList<T> {
  readonly items: readonly T[];
  readonly problems: readonly string[];
}

export interface PlatformReadLimits {
  readonly bytes: number;
  readonly ms: number;
}

export interface PlatformExit {
  readonly kind: "exited";
  readonly exitCode: number;
  readonly stdout: Buffer;
  readonly stderr: string;
}

export type PlatformStop =
  | { readonly kind: "too_large"; readonly stdout: Buffer; readonly bytes: number }
  | { readonly kind: "timed_out"; readonly stdout: Buffer; readonly ms: number };

export type PlatformRead = PlatformExit | PlatformStop;

export type PlatformFailure = "cli_missing" | "signed_out" | "not_found" | "no_repository" | "failed";

/** Who gave a 👎 and when; both are outside data. */
export interface PlatformReaction {
  readonly user: string | null;
  readonly createdAt: string | null;
}

export interface CommentThumbsDowns {
  readonly id: string;
  readonly reactions: readonly PlatformReaction[];
}

/** `unread` holds the ids of the comments whose 👎 could not be read, and `problems` says why. */
export interface PlatformThumbsDowns {
  readonly read: readonly CommentThumbsDowns[];
  readonly unread: readonly string[];
  readonly problems: readonly string[];
}

export interface Platform {
  mergeRequest(number: number): Promise<MergeRequest>;
  comments(number: number): Promise<PlatformComments>;
  thumbsDowns(number: number, comments: readonly PlatformComment[]): Promise<PlatformThumbsDowns>;
}

export type CommentRefKind = "review_comment" | "issue_comment" | "review" | "note";

/** `marker` ends `body`: a platform that gives no id for a written comment finds it again by this marker. */
export interface PlatformLineComment {
  readonly file: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly body: string;
  readonly marker: string;
}

/** `message` starts with `not written:` when the platform wrote nothing for sure. */
export interface FailedWrite {
  readonly kind: "failed";
  readonly message: string;
}

export type LineCommentOutcome =
  | { readonly kind: "written"; readonly ref: string }
  | { readonly kind: "refused"; readonly reason: string }
  | FailedWrite;

export interface LineCommentWrite {
  readonly outcomes: readonly LineCommentOutcome[];
  readonly problems: readonly string[];
}

/** `refused` means the comment to update cannot be changed by this account or is gone, and nothing was written. */
export type GeneralCommentWrite =
  | { readonly kind: "written"; readonly ref: string; readonly updated: boolean }
  | { readonly kind: "refused"; readonly reason: string }
  | FailedWrite;

/** Whether a text is a comment the review wrote itself, judged from the text alone, never from its author. */
export type OwnText = (text: string) => boolean;

/** Neither write method throws for a write the platform failed at; the outcome says what happened. */
export interface PlatformWriter {
  /** `undefined` when nothing stands in the way. It is asked before any model is called. */
  blocked(number: number, own: OwnText): Promise<string | undefined>;

  writeLineComments(
    number: number,
    headSha: string,
    comments: readonly PlatformLineComment[],
    own: OwnText,
  ): Promise<LineCommentWrite>;

  /**
   * Writes a comment of the conversation, such as the summary or the guide. With `existing`, that comment gets the new
   * text or the write is `refused`; without it a new comment is made.
   */
  writeGeneralComment(number: number, body: string, existing?: string): Promise<GeneralCommentWrite>;
}
