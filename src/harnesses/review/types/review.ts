import type {
  HarnessLogger,
  LlmSession,
  PartialReason,
  SkillCatalog,
  ToolClass,
  UsageTotals,
} from "@kerpetensh/harness-kit";
import type { z } from "zod";
import type { Finding } from "../../../api/types/api.generated.ts";
import type { ExtraReview } from "../../../capability/config/types/config.ts";
import type { SkippedFile } from "../../../layer/change/types/change.ts";
import type { DiffGroup, GroupFit } from "../../../layer/change/types/group.ts";
import type {
  CountedVerdict,
  FactSentences,
  JudgeFacts,
  Scored,
  ScoredAction,
} from "../../../layer/scoring/types/scoring.ts";
import type { FlowStepLimitReason, JudgeOutput } from "../../judge/types/judge.ts";
import type { ProviderLlm, RoleHarnessOptions, UsageEntry } from "../../types/harnesses.ts";
import type { reviewerFinding } from "../schemas/reviewer-output-schema.ts";

export type ReviewerFinding = z.infer<typeof reviewerFinding>;

/** A finding that points at real lines, with the fingerprint of those lines at the head commit. */
export type CandidateFinding = ReviewerFinding & Pick<Finding, "fingerprint">;

export interface PartFinding {
  readonly part: number;
  readonly finding: CandidateFinding;
}

export interface DiscussedFinding {
  readonly title: string;
  readonly file: string;
  readonly reason?: string;
}

/** `step` is the number of model steps that had ended when the finding was refused. */
export interface RefusedFinding {
  readonly finding: ReviewerFinding;
  readonly step: number;
}

export interface RuleFile {
  readonly name: string;
  readonly sameText: readonly string[];
  readonly text: string;
}

/** The review rules the organization set in the backend. */
export interface CentralRules {
  readonly text: string | undefined;
  readonly alone: boolean;
}

export interface SkippedRuleFile {
  readonly name: string;
  readonly reason: string;
}

/**
 * `reviewChanged` says that the head commit holds another `REVIEW.md` than the commit the change goes into; the file of
 * the head is then not in force.
 */
export interface RuleFileSet {
  readonly files: readonly RuleFile[];
  readonly skipped: readonly SkippedRuleFile[];
  readonly reviewChanged: boolean;
}

export type RuleFileText =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string };

/** `sha` is the old side of the diff; `commitMessages` are outside data. */
export interface ReviewedSince {
  readonly sha: string;
  readonly commitMessages: string;
}

/** A span of lines of a file at the head commit, both ends included, counted from 1. */
export interface LineSpan {
  readonly from: number;
  readonly to: number;
}

/** `metaLines`: the cut part has a line that is no line of the file, such as the no-newline marker. */
export interface UnreadDiff {
  readonly lines: LineSpan | undefined;
  readonly removedLines: boolean;
  readonly metaLines: boolean;
}

export interface PartCut extends UnreadDiff {
  readonly path: string;
  readonly limit: number;
}

export interface ReviewerPart {
  readonly number: number;
  readonly count: number;
  readonly cut?: PartCut;
}

/**
 * A comment of the merge request for the reviewer. `own` says Kerpeten wrote it, read from its marker alone; `author`,
 * `text` and `file` are outside data. `lines` count in the old side when `oldSide` is true.
 */
export interface ReviewComment {
  readonly id: string;
  readonly own: boolean;
  readonly author: string | null;
  readonly text: string;
  readonly file: string | null;
  readonly lines: LineSpan | null;
  readonly oldSide: boolean;
  readonly commit: string | null;
  readonly replyTo: string | null;
  readonly createdAt: string | null;
}

/**
 * `known` are findings the team does not want, `written` those of an earlier session of this review. With `part` the
 * review is split and `patch` is the diff of that part alone. `comments` is there for a merge request, for the reviewer
 * only.
 */
export interface ReviewerRequest {
  readonly title: string;
  readonly description: string;
  readonly patch: string;
  readonly changedFiles: readonly string[];
  readonly since?: ReviewedSince;
  readonly skippedFiles: readonly SkippedFile[];
  readonly known: readonly DiscussedFinding[];
  readonly written?: readonly DiscussedFinding[];
  readonly comments?: readonly ReviewComment[];
  readonly rules: readonly RuleFile[];
  readonly skills?: SkillCatalog;
  readonly extraContext?: string;
  readonly commentLanguage: string;
  readonly promptVersion: string;
  readonly part?: ReviewerPart;
  readonly extraReview?: ExtraReview;
}

export type ReviewerStageBase = Omit<ReviewerRequest, "patch" | "part">;

/** What a model is given about the change: the reviewer of a part, and the judge of a finding of that part. */
export type ChangeInput = Omit<ReviewerRequest, "commentLanguage" | "promptVersion" | "extraReview">;

export type ChangeReader = "reviewer" | "judge" | "guide";

/** What a model is given about the change before its diff. */
export type ChangeHead = Omit<ChangeInput, "patch" | "part">;

/**
 * How the diff reaches a session: the change has `parts` parts, and with `oneSession` the session gets several, one
 * after the other. `from` is the first part it gets, when an earlier session reviewed those before it.
 */
export interface ChangeSplit {
  readonly parts: number;
  readonly oneSession: boolean;
  readonly from?: number;
}

/** One message that gives a session the diff of the change, or of one part of it. */
export interface DiffPart {
  readonly patch: string;
  readonly part?: ReviewerPart;
}

/** What one reviewer session gets: the change, and its diff in `parts`, each given when the one before it ended. */
export interface ReviewerSessionRequest extends ReviewerStageBase {
  readonly parts: readonly DiffPart[];
  readonly oneSession?: boolean;
}

/** One message of a reviewer session: what the change is, or the diff of one part of it. */
export type ReviewerMessage =
  | { readonly kind: "change"; readonly change: ChangeHead; readonly split: ChangeSplit }
  | { readonly kind: "diff"; readonly change: ChangeInput; readonly split: ChangeSplit };

/** `filesRead` lists the files the session has read so far, for the checkpoint of a compaction. */
export interface ReviewerHarnessOptions extends RoleHarnessOptions {
  readonly session?: () => LlmSession | undefined;
  readonly filesRead?: () => string;
  readonly followUp?: boolean;
}

/**
 * The parts a new session goes on with after a session ended early: `jobs` begin with the part that was open,
 * `count` is the total parts of the change, and `priorFindings` holds all findings written in earlier parts.
 */
export interface RestOfParts {
  readonly jobs: readonly ReviewerJob[];
  readonly count: number;
  readonly priorFindings: readonly ReviewerFinding[];
}

/** What the pool reads of a session that got several parts, also of two sessions that shared them. */
export type SessionParts = Pick<ReviewerSessionRun, "parts" | "partialReason" | "error" | "compactions">;

export type DataBlock = (name: string, body: string) => string;

/** `patchLimit` is the number of characters the diff of one part is cut at; left out, it is the reviewer's input limit. */
export interface ReviewerStageRequest {
  readonly base: ReviewerStageBase;
  readonly groups: readonly DiffGroup[];
  readonly patchLimit?: number;
}

/**
 * With `parallel` 1 one session reviews every part, one after the other; with a higher number each part has a session
 * of its own. `durationMinutes` holds for all sessions together, counted from `start`; `maxToolCalls` holds for each
 * part.
 */
export interface ReviewerStageLimits {
  readonly parallel: number;
  readonly maxToolCalls?: number;
  readonly durationMinutes: number;
  readonly start: number;
}

export interface ReviewerStageOptions {
  readonly llm: ProviderLlm;
  readonly limits: ReviewerStageLimits;
  readonly now: () => number;
  readonly log: HarnessLogger;
  readonly nonce?: string;
  /** The error that stopped the model provider for every later call; asked before each session starts. */
  readonly stop?: () => Error | undefined;
  /** The size of the model's context window in tokens; with it a session that comes close to it is compacted. */
  readonly contextWindow?: number;
  /** Tools for every session of the stage, offered after the reviewer's own. */
  readonly tools?: readonly ToolClass[];
  /** Runs the extra follow-up pass after the main review when true or omitted. */
  readonly followUp?: boolean;
}

export interface ReadRequest {
  readonly path: string;
  readonly start: number;
  readonly end?: number;
}

export interface OpenReadCount {
  readonly count: number;
  readonly span: LineSpan;
}

export interface ReadGuardFile {
  totalLines: number | undefined;
  emptyActive: boolean;
  emptySessionReads: number;
  readonly activeSpans: LineSpan[];
  readonly activeRequests: Map<string, LineSpan>;
  readonly sessionSpans: LineSpan[];
  readonly sessionRequests: Map<string, OpenReadCount>;
}

/** `number` counts from 1. */
export interface ReviewerJob {
  readonly number: number;
  readonly group: DiffGroup;
  readonly cut?: PartCut;
}

/**
 * `partial`: findings given, but stopped at a limit or left the cut part of the diff unread. `failed`: no findings.
 * `not_started`: the time was up, the model provider stopped first, or the model session could not start.
 */
export type ReviewPartStatus = "reviewed" | "partial" | "failed" | "not_started";

export type NotReviewedReason = "failed" | "time_budget" | "model_error" | "not_started" | "diff_unread";

export interface NotReviewedFile {
  readonly path: string;
  readonly part: number;
  readonly reason: NotReviewedReason;
}

export interface ReviewPart {
  readonly number: number;
  readonly files: readonly string[];
  readonly fit: GroupFit;
  readonly status: ReviewPartStatus;
  readonly reason?: string;
  readonly diffCutAt?: number;
  readonly findings: readonly ReviewerFinding[];
  readonly toolCalls: number;
  readonly steps: number;
}

export interface SlotOutcome {
  readonly status: ReviewPartStatus;
  readonly reason: string | undefined;
  readonly notReviewed?: NotReviewedReason;
  readonly unread?: string | undefined;
  readonly partialReason: PartialReason | undefined;
  readonly error?: string | undefined;
  readonly completed: boolean;
}

export interface ReviewerSlot {
  readonly part: ReviewPart;
  readonly notReviewed: readonly NotReviewedFile[];
  readonly partialReason: PartialReason | undefined;
  readonly error: string | undefined;
  readonly completed: boolean;
}

/** What a session gave for one part: enough to say how the part ended. */
export type PartRun = Pick<ReviewerRun, "completed" | "findings" | "partialReason" | "error" | "toolCalls" | "steps">;

/** The slot of a part that had a session of its own, with how often that session was compacted. */
export interface SessionSlot {
  readonly slot: ReviewerSlot;
  readonly compactions: number;
}

/** The slots of all parts, in their order, with what the sessions used together. */
export interface ReviewedParts {
  readonly slots: readonly ReviewerSlot[];
  readonly totals: UsageTotals;
  readonly compactions: number;
}

/**
 * `diffCutAt` is the limit the diff was cut at in the reviewer's input; such a run did not read the whole diff and is
 * not whole.
 */
export interface ReviewerRun {
  readonly completed: boolean;
  readonly findings: readonly ReviewerFinding[];
  readonly partialReason: PartialReason | undefined;
  readonly diffCutAt: number | undefined;
  readonly error: string | undefined;
  readonly usage: UsageEntry;
  readonly unknownUsageCalls: number;
  readonly toolCalls: number;
  readonly steps: number;
  readonly promptVersion: string;
  /** How often the session was shortened to a summary because it came close to the model's context window. */
  readonly compactions: number;
}

/** What became of one part of the diff that a session was given; `findings` were written while it was open. */
export interface ReviewedPart {
  readonly followUpFailed?: true;
  readonly partialReason: PartialReason | undefined;
  readonly findings: readonly ReviewerFinding[];
  readonly toolCalls: number;
  readonly steps: number;
}

/**
 * `parts` has an entry for each part the session was given, in their order: a part after the one the session
 * ended in has none. `compactions` counts how often the session was shortened to a summary.
 */
export interface ReviewerSessionRun extends Omit<ReviewerRun, "diffCutAt"> {
  readonly parts: readonly ReviewedPart[];
}

/**
 * `completed` is true when at least one session gave its findings; `error` is then `undefined`, and otherwise the error
 * of the first session that failed.
 */
export interface ReviewerStage {
  readonly completed: boolean;
  readonly findings: readonly ReviewerFinding[];
  readonly partialReason: PartialReason | undefined;
  readonly error: string | undefined;
  readonly usage: UsageEntry;
  readonly unknownUsageCalls: number;
  readonly toolCalls: number;
  readonly steps: number;
  readonly promptVersion: string;
  readonly parts: readonly ReviewPart[];
  /** The request of each part, in the order of `parts`. */
  readonly inputs: readonly ReviewerRequest[];
  /** How often a session was shortened to a summary because it came close to the model's context window. */
  readonly compactions: number;
  readonly notReviewed: readonly NotReviewedFile[];
}

export interface ListBlock {
  readonly text: string;
  readonly omitted: number;
}

/** `cut` counts the comments whose text was cut. */
export interface CommentListBlock extends ListBlock {
  readonly total: number;
  readonly cut: number;
}

export interface ReviewerContextSpec {
  readonly MAX_PATCH_CHARS: number;
  readonly MAX_DISCUSSED_ITEMS: number;
  readonly MAX_DISCUSSED_CHARS: number;
  readonly MAX_COMMENTS: number;
  readonly MAX_COMMENT_CHARS: number;
  readonly MAX_COMMENTS_CHARS: number;
  readonly MAX_TEXT_CHARS: number;
  readonly MAX_CHANGED_FILES: number;
  readonly MAX_CHANGED_FILES_CHARS: number;
  readonly MAX_SKIPPED_FILES: number;
  readonly MAX_SKIPPED_FILES_CHARS: number;
  readonly MAX_RULE_FILE_CHARS: number;
}

export type DropReason =
  | "bad_path"
  | "no_file"
  | "unreadable_file"
  | "bad_range"
  | "line_outside"
  | "blank_range"
  | "duplicate";

export interface LocalReviewResult {
  readonly baseSha: string;
  readonly headSha: string;
  readonly changedFiles: readonly string[];
  readonly skippedFiles: readonly SkippedFile[];
  readonly findings: readonly JudgedFinding[];
  readonly dropped: Readonly<Partial<Record<DropReason, number>>>;
  readonly clipped: number;
  readonly partial: boolean;
  readonly partialReason?: PartialReason;
  readonly reviewerPartialReason?: PartialReason;
  readonly judgePartialReason?: FlowStepLimitReason;
  readonly parts: readonly ReviewPart[];
  readonly notReviewed: readonly NotReviewedFile[];
  readonly failure?: string;
  readonly usage: readonly UsageEntry[];
  readonly toolCalls: number;
  readonly judgeToolCalls: number;
  readonly promptVersion: string;
}

export type JudgeLabelFields = JudgeFacts &
  CountedVerdict &
  FactSentences &
  Pick<JudgeOutput, "rationale"> &
  Scored & {
    readonly audit_reason?: NonNullable<Finding["audit_reason"]>;
  };

export interface JudgeErrorFields {
  readonly judge_error: string;
  readonly action: Extract<ScoredAction, "stored">;
}

export type JudgedFinding = CandidateFinding & (JudgeLabelFields | JudgeErrorFields);

export interface FilteredCandidates {
  readonly kept: readonly CandidateFinding[];
  readonly dropped: Readonly<Partial<Record<DropReason, number>>>;
  readonly clipped: number;
}

/** `parts` gives, for each kept finding, the number of the part it comes from. */
export interface Candidates extends FilteredCandidates {
  readonly parts: readonly number[];
}

export type CandidateFile = readonly string[] | "missing" | "unreadable";

export type CandidateLines = Pick<Finding, "start_line" | "end_line">;

export type CandidateCheck<F extends CandidateLines> =
  | { readonly kind: "keep"; readonly finding: F; readonly clipped: boolean }
  | { readonly kind: "drop"; readonly reason: DropReason };
