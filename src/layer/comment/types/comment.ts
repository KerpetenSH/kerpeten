import type { Finding } from "../../../api/types/api.generated.ts";
import type {
  JudgedFinding,
  JudgeErrorFields,
  JudgeLabelFields,
  ReviewerFinding,
} from "../../../harnesses/review/types/review.ts";
import type { CommentableLines } from "../CommentableLines.ts";

/**
 * What a review does with a finding on a merge request: a comment on its lines, an entry of the summary comment,
 * nothing because it is only stored, or nothing because a line comment for it is already there.
 */
export type PlannedAction = Extract<Finding["action"], "inline" | "summary" | "stored" | "suppressed_duplicate">;

/**
 * A judged finding with the action the comment plan gives it. A finding the judge did not label stays stored.
 * `comment_ref` is there once the comments are written: for the action `inline` the ref of the finding's line comment,
 * for `summary` the ref of the summary comment. A stored finding and a duplicate carry none, and neither does any
 * finding of a plan that was not written.
 */
export type PlannedFinding =
  | (ReviewerFinding &
      Omit<JudgeLabelFields, "action"> & { readonly action: PlannedAction; readonly comment_ref?: string })
  | (ReviewerFinding & JudgeErrorFields);

/** A finding as the comment plan orders and writes it: judged, with the scorer's action or the plan's. */
export type RankedFinding = JudgedFinding | PlannedFinding;

/** Where a finding points: its file and its first and last line. */
export type FindingPlace = Pick<Finding, "file" | "start_line" | "end_line">;

/** Lines of a file from `start` to `end`, both counted. */
export interface LineRange {
  readonly start: number;
  readonly end: number;
}

/** What the hidden marker of a line comment says: the commit the review was of, and the finding's file and lines. */
export interface FindingMark {
  readonly kind: "finding";
  readonly version: number;
  readonly headSha: string;
  readonly file: string;
  readonly startLine: number;
  readonly endLine: number;
}

/**
 * What the hidden marker of the summary comment says: the last reviewed commit of the merge request, in `headSha`.
 * That is the commit a whole run was of. A run that was not whole names the commit it started from, so the name of the
 * field says what it holds only for a whole run.
 */
export interface SummaryMark {
  readonly kind: "summary";
  readonly version: number;
  readonly headSha: string;
}

export type CommentMark = FindingMark | SummaryMark;

/**
 * A comment of Kerpeten that is already on the merge request: whether it sits on lines or belongs to the merge
 * request as a whole, what its marker says, the ref that names it on its platform, and the account that wrote it as
 * the platform names it, `null` when the platform names none. The marker makes it Kerpeten's, never its author. The
 * author says whose run wrote it: the last reviewed commit is read only from a summary comment of the account that
 * runs the review, because anybody can write a comment that ends with a marker.
 */
export interface WrittenComment {
  readonly kind: "line" | "general";
  readonly mark: CommentMark;
  readonly ref: string;
  readonly author: string | null;
}

/** A summary comment of Kerpeten that is on the merge request: a written comment whose marker is the summary's. */
export type WrittenSummary = WrittenComment & { readonly mark: SummaryMark };

/**
 * The commits one run reviewed, as its summary comment tells them. The run started from `fromSha`: the last reviewed
 * commit when the run is `incremental`, the base of the whole change when it is not.
 */
export interface ReviewedCommits {
  readonly fromSha: string;
  readonly incremental: boolean;
}

/**
 * What the summary comment says about the `.kerpeten.yml` of the change. `not_in_force`: the change holds other
 * settings than `targetSha`, the commit of the branch it goes into, and the review used the file of that commit.
 * `from_change`: that commit has no usable file, and the review used the file of the change.
 */
export interface ConfigNotice {
  readonly kind: "not_in_force" | "from_change";
  readonly targetSha: string;
}

/**
 * What the comment plan is made from. `partialReason` is given when the review ended early, and `notReviewed` counts
 * the changed files the review did not review. `lines` are the lines of the whole change of the merge
 * request, also when the run reviewed only its last commits: the platform takes a line comment on the whole change.
 */
export interface CommentPlanInput {
  readonly findings: readonly JudgedFinding[];
  readonly lines: CommentableLines;
  readonly written: readonly WrittenComment[];
  readonly headSha: string;
  readonly reviewed: ReviewedCommits;
  readonly maxInlineComments: number;
  readonly partialReason?: string;
  readonly notReviewed?: number;
  readonly config?: ConfigNotice;
}

/**
 * A comment on lines of a file, with the text to write. `cut` says that a part of the finding's text did not fit.
 * `ref` names the comment on its platform once it is written.
 */
export interface LineComment {
  readonly file: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly body: string;
  readonly cut: boolean;
  readonly ref?: string;
}

/**
 * The one summary comment of a merge request, with the text to write. `omitted` counts the findings of the summary
 * that the text does not show because it would be too long; the text says the same number. `ref` names the comment
 * on its platform once it is written.
 */
export interface SummaryComment {
  readonly body: string;
  readonly omitted: number;
  readonly ref?: string;
}

/** How many findings got each action. */
export interface CommentPlanCounts {
  readonly inline: number;
  readonly summary: number;
  readonly duplicate: number;
  readonly stored: number;
}

/**
 * What a review would write to a merge request: every finding in the order it was given, with its action, the line
 * comments and the summary comment. Nothing of it is written by the plan itself. After the write, the plan says what
 * was written: the line comments are the written ones, and the comments and the findings carry their refs.
 */
export interface CommentPlan {
  readonly findings: readonly PlannedFinding[];
  readonly lineComments: readonly LineComment[];
  readonly summary: SummaryComment;
  readonly counts: CommentPlanCounts;
}

/**
 * What became of one planned line comment when it was given to the platform: it was written and `ref` names it, the
 * platform refused a comment on its lines, or the write failed.
 */
export type LineCommentResult =
  | { readonly kind: "written"; readonly ref: string }
  | { readonly kind: "refused" }
  | { readonly kind: "failed" };

/**
 * What the plan after the line comments is made from: the plan, one result for each of its line comments in their
 * order, and what the summary text is written with, as the plan was made with it.
 */
export interface LineWriteInput {
  readonly plan: CommentPlan;
  readonly results: readonly LineCommentResult[];
  readonly headSha: string;
  readonly reviewed: ReviewedCommits;
  readonly partialReason?: string;
  readonly notReviewed?: number;
  readonly config?: ConfigNotice;
}

/**
 * What the summary comment says beside its findings. `unwritten` counts the findings whose line comment was given to
 * the platform and failed; it is left out before anything is written. `unjudged` counts the findings the judge could
 * not judge, which are stored and never written. `notReviewed` counts the changed files the review did not
 * review: a session of a split review that failed or stopped early, or a diff past the input limit left unread.
 * `config` says what became of the `.kerpeten.yml` of the change, when the summary has something to say about it.
 */
export interface SummaryFacts {
  readonly lineComments: number;
  readonly alreadyWritten: number;
  readonly unwritten?: number;
  readonly unjudged?: number;
  readonly partialReason?: string;
  readonly notReviewed?: number;
  readonly config?: ConfigNotice;
}

/** The fixed texts of a comment. */
export interface CommentWordSet {
  readonly heading: string;
  readonly fix: string;
  readonly openQuestion: string;
  readonly thumbsDown: string;
  readonly nothing: string;
  readonly untitled: string;
  readonly cut: string;
  reviewed(commit: string, lineComments: number, alreadyWritten: number): string;
  since(commit: string): string;
  unwritten(count: number): string;
  unjudged(count: number): string;
  partial(reason: string): string;
  notReviewed(count: number): string;
  configNotInForce(commit: string): string;
  configFromChange(commit: string): string;
  omitted(count: number): string;
}

/** An open fenced code block: the character and the length of its fence, and how far the fence was indented. */
export interface CodeFence {
  readonly char: string;
  readonly length: number;
  readonly indent: number;
}
