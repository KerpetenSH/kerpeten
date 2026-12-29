import type { Finding } from "../../../api/types/api.generated.ts";
import type { GuideStage, GuideStop } from "../../../harnesses/guide/types/guide.ts";
import type {
  ExtraReviewFlag,
  JudgedExtraFinding,
  NotValidExtraFields,
  ValidExtraFields,
} from "../../../harnesses/review/types/extra-review.ts";
import type {
  CandidateFinding,
  JudgedFinding,
  JudgeErrorFields,
  JudgeLabelFields,
} from "../../../harnesses/review/types/review.ts";
import type { CommentableLines } from "../CommentableLines.ts";

export type PlannedAction = Extract<Finding["action"], "inline" | "summary" | "stored" | "suppressed_duplicate">;

export type JudgedPlannedFinding =
  | (CandidateFinding &
      Omit<JudgeLabelFields, "action"> & { readonly action: PlannedAction; readonly comment_ref?: string })
  | (CandidateFinding & JudgeErrorFields);

/**
 * A finding whose fingerprint is the one of a Kerpeten line comment with a thumbs-down: it is neither judged nor
 * written. `comment_ref` is that comment, and is missing when it is on an earlier merge request.
 */
export type KnownFinding = CandidateFinding & {
  readonly action: Extract<Finding["action"], "suppressed_known">;
  readonly comment_ref?: string;
};

export type KnownExtraFinding = KnownFinding & ExtraReviewFlag;

/** The finding that is shown for the same defect; `extra_review` is missing when it is of the normal review. */
export interface ShownDefect extends Pick<Finding, "file" | "start_line" | "end_line" | "title"> {
  readonly extra_review?: string;
}

/** A valid finding with `duplicate_of` is stored, because that finding is shown for the same defect. */
export type PlaceableExtraFinding = CandidateFinding &
  ExtraReviewFlag &
  Omit<ValidExtraFields, "action"> & {
    readonly action: PlannedAction;
    readonly comment_ref?: string;
    readonly duplicate_of?: ShownDefect;
  };

export type NotValidExtraFinding = CandidateFinding & ExtraReviewFlag & NotValidExtraFields;

export type JudgedPlannedExtraFinding =
  | PlaceableExtraFinding
  | NotValidExtraFinding
  | (CandidateFinding & ExtraReviewFlag & JudgeErrorFields);

export type PlannedExtraFinding = JudgedPlannedExtraFinding | KnownExtraFinding;

export type PlannedFinding = JudgedPlannedFinding | KnownFinding | PlannedExtraFinding;

/** A finding of the normal review with a score, or with a judge error in its place. */
export type ScoredFinding = JudgedFinding | JudgedPlannedFinding;

export type RankedFinding = ScoredFinding | JudgedPlannedExtraFinding;

/** A finding whose place the planner chooses; one without a verdict and one that is not valid stay stored. */
export type WritableFinding =
  | (CandidateFinding & Omit<JudgeLabelFields, "action"> & { readonly action: PlannedAction })
  | PlaceableExtraFinding;

/**
 * What came of an extra review. `reviewerReason` says why its reviewer failed or stopped early, `judgeReason` why the
 * judge left findings of it without a verdict; `error` is the message behind either.
 */
export interface ExtraReviewReport {
  readonly name: string;
  readonly status: "completed" | "partial" | "failed";
  readonly reviewerReason?: string;
  readonly judgeReason?: string;
  readonly error?: string;
}

/** The report of an extra review with what came of its findings. */
export interface ExtraReviewFacts {
  readonly report: ExtraReviewReport;
  readonly counts: ExtraReviewCounts;
}

export interface JudgedExtraReview {
  readonly report: ExtraReviewReport;
  readonly findings: readonly (JudgedExtraFinding | PlaceableExtraFinding)[];
  readonly known: readonly KnownExtraFinding[];
}

/**
 * The extra reviews in the order of the configuration. `sameDefects` holds groups of places in one list: the findings
 * of the normal review, then those of each extra review.
 */
export interface JudgedExtraReviews {
  readonly reviews: readonly JudgedExtraReview[];
  readonly sameDefects: readonly (readonly number[])[];
}

/** What came of the findings of one extra review; every finding is in one count. */
export interface ExtraReviewCounts {
  readonly inline: number;
  readonly summary: number;
  readonly not_valid: number;
  readonly same_defect: number;
  readonly already_written: number;
  readonly known: number;
  readonly unjudged: number;
  readonly not_written: number;
}

export type PlaceableFinding = JudgedFinding | JudgedExtraFinding | JudgedPlannedExtraFinding;

/** Where a finding goes before the limits, and the limits that hold for the findings of one review. */
export interface PlaceRules {
  readonly place: (finding: PlaceableFinding) => PlannedAction;
  readonly maxInlineComments: number;
  readonly maxSummaryComments: number;
}

/** `limited` counts the findings that the summary limit left out. */
export interface PlacedFindings {
  readonly findings: readonly PlannedFinding[];
  readonly limited: number;
}

export interface IndexedFinding {
  readonly finding: JudgedPlannedFinding | JudgedPlannedExtraFinding;
  readonly index: number;
}

export type FindingPlace = Pick<Finding, "file" | "start_line" | "end_line" | "fingerprint">;

export interface LineRange {
  readonly start: number;
  readonly end: number;
}

/** `fingerprint` is there from version 2 on; a version 1 marker has none. */
export interface FindingMark {
  readonly kind: "finding";
  readonly version: number;
  readonly headSha: string;
  readonly file: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly fingerprint?: string;
}

/**
 * `headSha` is the last reviewed commit: the head of a whole run, or the commit a run that was not whole started from.
 */
export interface SummaryMark {
  readonly kind: "summary";
  readonly version: number;
  readonly headSha: string;
}

/** `headSha` is the commit the guide describes. */
export interface GuideMark {
  readonly kind: "guide";
  readonly version: number;
  readonly headSha: string;
}

export type CommentMark = FindingMark | SummaryMark | GuideMark;

/** Only the author, never the marker, says whose run wrote it. */
export interface WrittenComment {
  readonly kind: "line" | "general";
  readonly mark: CommentMark;
  readonly ref: string;
  readonly author: string | null;
}

export type WrittenSummary = WrittenComment & { readonly mark: SummaryMark };

export type WrittenGuide = WrittenComment & { readonly mark: GuideMark };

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

/** The run whose findings are written again: when it ended and the merge request it was of. */
export interface ReplayNotice {
  readonly runId: string;
  readonly finishedAt: string;
  readonly mergeRequest: string;
}

/** `lines` are the lines of the whole change, also when the run reviewed only its last commits. */
export interface CommentPlanInput {
  readonly findings: readonly JudgedFinding[];
  readonly lines: CommentableLines;
  readonly written: readonly WrittenComment[];
  readonly known: readonly KnownFinding[];
  readonly extras?: JudgedExtraReviews;
  readonly headSha: string;
  readonly reviewed: ReviewedCommits;
  readonly maxInlineComments: number;
  readonly maxSummaryComments: number;
  readonly partialReason?: string;
  readonly notReviewed?: number;
  readonly config?: ConfigNotice;
  readonly replay?: ReplayNotice;
}

export interface LineComment {
  readonly file: string;
  readonly startLine: number;
  readonly endLine: number;
  readonly body: string;
  readonly cut: boolean;
  readonly ref?: string;
}

export interface SummaryComment {
  readonly body: string;
  readonly omitted: number;
  readonly limited?: number;
  readonly ref?: string;
}

export interface CommentPlanCounts {
  readonly inline: number;
  readonly summary: number;
  readonly duplicate: number;
  readonly known: number;
  readonly stored: number;
}

export interface CommentPlan {
  readonly findings: readonly PlannedFinding[];
  readonly lineComments: readonly LineComment[];
  readonly summary: SummaryComment;
  readonly counts: CommentPlanCounts;
  readonly extraReviews?: readonly ExtraReviewReport[];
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
  readonly maxSummaryComments?: number;
  readonly partialReason?: string;
  readonly notReviewed?: number;
  readonly config?: ConfigNotice;
  readonly replay?: ReplayNotice;
}

export interface SummaryFacts {
  readonly lineComments: number;
  readonly alreadyWritten: number;
  readonly known?: number;
  readonly unwritten?: number;
  readonly unjudged?: number;
  readonly summaryLimited?: number;
  readonly partialReason?: string;
  readonly notReviewed?: number;
  readonly config?: ConfigNotice;
  readonly replay?: ReplayNotice;
  readonly extras?: readonly ExtraReviewFacts[];
}

export interface CommentWordSet {
  readonly heading: string;
  readonly fix: string;
  readonly openQuestion: string;
  readonly thumbsDown: string;
  readonly nothing: string;
  readonly untitled: string;
  readonly cut: string;
  /** What came of the findings of an extra review, in the order the comment says it. */
  readonly extraOutcomes: Readonly<Record<keyof ExtraReviewCounts, (count: number) => string>>;
  readonly extraNothing: string;
  extraReview(name: string, outcome: string): string;
  extraFailed(name: string, reason: string): string;
  extraPartial(name: string, reason: string): string;
  extraUnjudged(name: string, count: number, reason: string): string;
  reviewed(commit: string, lineComments: number, alreadyWritten: number, known: number): string;
  since(commit: string): string;
  unwritten(count: number): string;
  unjudged(count: number): string;
  partial(reason: string): string;
  notReviewed(count: number): string;
  configNotInForce(commit: string): string;
  configFromChange(commit: string): string;
  replayed(notice: ReplayNotice): string;
  omitted(count: number): string;
  summaryLimited(count: number): string;
}

export interface GuideWordSet {
  readonly heading: string;
  readonly flow: string;
  readonly files: string;
  readonly check: string;
  readonly findings: string;
  readonly mechanical: string;
  readonly mechanicalNote: string;
  readonly notReviewed: string;
  readonly notReviewedNote: string;
  readonly otherFindings: string;
  readonly blindSpot: string;
  readonly stages: Readonly<Record<GuideStage["status"], string>>;
  readonly depths: Readonly<Record<GuideStop["depth"], string>>;
  describes(commit: string): string;
  more(count: number): string;
  stopsOmitted(count: number): string;
}

/** The body of the guide comment, and how many stops it leaves out because the comment would be too long. */
export interface GuideComment {
  readonly body: string;
  readonly omittedStops: number;
}

export interface CodeFence {
  readonly char: string;
  readonly length: number;
  readonly indent: number;
}
