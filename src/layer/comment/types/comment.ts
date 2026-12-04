import type { Finding } from "../../../api/types/api.generated.ts";
import type {
  JudgedFinding,
  JudgeErrorFields,
  JudgeLabelFields,
  ReviewerFinding,
} from "../../../harnesses/review/types/review.ts";
import type { CommentableLines } from "../CommentableLines.ts";

export type PlannedAction = Extract<Finding["action"], "inline" | "summary" | "stored" | "suppressed_duplicate">;

/**
 * A judged finding with its planned action; once the comments are written, `comment_ref` is the ref of its line comment
 * or of the summary comment.
 */
export type PlannedFinding =
  | (ReviewerFinding &
      Omit<JudgeLabelFields, "action"> & { readonly action: PlannedAction; readonly comment_ref?: string })
  | (ReviewerFinding & JudgeErrorFields);

export type RankedFinding = JudgedFinding | PlannedFinding;

export type FindingPlace = Pick<Finding, "file" | "start_line" | "end_line">;

/** Lines of a file from `start` to `end`, both counted. */
export interface LineRange {
  readonly start: number;
  readonly end: number;
}

export interface FindingMark {
  readonly kind: "finding";
  readonly version: number;
  readonly headSha: string;
  readonly file: string;
  readonly startLine: number;
  readonly endLine: number;
}

/**
 * `headSha` is the last reviewed commit: the head of a whole run, or the commit a run that was not whole started from.
 */
export interface SummaryMark {
  readonly kind: "summary";
  readonly version: number;
  readonly headSha: string;
}

export type CommentMark = FindingMark | SummaryMark;

/**
 * A comment of Kerpeten already on the merge request; `author` is `null` when the platform names none. Only the author,
 * never the marker, says whose run wrote it.
 */
export interface WrittenComment {
  readonly kind: "line" | "general";
  readonly mark: CommentMark;
  readonly ref: string;
  readonly author: string | null;
}

export type WrittenSummary = WrittenComment & { readonly mark: SummaryMark };

/**
 * `fromSha` is the last reviewed commit when the run is `incremental`, and the base of the whole change when it is not.
 */
export interface ReviewedCommits {
  readonly fromSha: string;
  readonly incremental: boolean;
}

/**
 * `not_in_force`: the review used the `.kerpeten.yml` of `targetSha`, not the one of the change. `from_change`: that
 * commit has no usable file, so the file of the change was used.
 */
export interface ConfigNotice {
  readonly kind: "not_in_force" | "from_change";
  readonly targetSha: string;
}

/**
 * `lines` are the lines of the whole change, also when the run reviewed only its last commits; `partialReason` is given
 * when the review ended early.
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

/** `cut` says that a part of the finding's text did not fit; `ref` names the comment once it is written. */
export interface LineComment {
  readonly file: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly body: string;
  readonly cut: boolean;
  readonly ref?: string;
}

/**
 * `omitted` counts the findings the text does not show because it would be too long; `ref` names the comment once it is
 * written.
 */
export interface SummaryComment {
  readonly body: string;
  readonly omitted: number;
  readonly ref?: string;
}

export interface CommentPlanCounts {
  readonly inline: number;
  readonly summary: number;
  readonly duplicate: number;
  readonly stored: number;
}

/**
 * What a review would write to a merge request, with the findings in the order they were given; after the write it says
 * what was written and carries the refs.
 */
export interface CommentPlan {
  readonly findings: readonly PlannedFinding[];
  readonly lineComments: readonly LineComment[];
  readonly summary: SummaryComment;
  readonly counts: CommentPlanCounts;
}

export type LineCommentResult =
  | { readonly kind: "written"; readonly ref: string }
  | { readonly kind: "refused" }
  | { readonly kind: "failed" };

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
 * `unwritten` counts the findings whose line comment failed to be written, `unjudged` those the judge could not judge,
 * and `notReviewed` the changed files the review did not review.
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

export interface CodeFence {
  readonly char: string;
  readonly length: number;
  readonly indent: number;
}
