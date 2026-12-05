import type { HarnessLogger, PartialReason, SkillCatalog } from "@kerpetensh/harness-kit";
import type { z } from "zod";
import type { Finding } from "../../../api/types/api.generated.ts";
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
import type { ProviderLlm, UsageEntry } from "../../types/harnesses.ts";
import type { reviewerFinding } from "../schemas/reviewer-output-schema.ts";

export type ReviewerFinding = z.infer<typeof reviewerFinding>;

export interface PartFinding {
  readonly part: number;
  readonly finding: ReviewerFinding;
}

export interface DiscussedFinding {
  readonly title: string;
  readonly file: string;
  readonly reason?: string;
}

export interface RuleFile {
  readonly name: string;
  readonly sameText: readonly string[];
  readonly text: string;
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

export interface UnreadDiff {
  readonly lines: LineSpan | undefined;
  readonly removedLines: boolean;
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
 * With `part` the review is split and `patch` is the diff of that part alone, while `changedFiles` still lists every
 * reviewed file.
 */
export interface ReviewerRequest {
  readonly title: string;
  readonly description: string;
  readonly patch: string;
  readonly changedFiles: readonly string[];
  readonly since?: ReviewedSince;
  readonly skippedFiles: readonly SkippedFile[];
  readonly known: readonly DiscussedFinding[];
  readonly rules: readonly RuleFile[];
  readonly skills?: SkillCatalog;
  readonly extraContext?: string;
  readonly commentLanguage: string;
  readonly promptVersion: string;
  readonly part?: ReviewerPart;
}

export type ReviewerStageBase = Omit<ReviewerRequest, "patch" | "part">;

/** What a model is given about the change: the reviewer of a part, and the judge of a finding of that part. */
export type ChangeInput = Omit<ReviewerRequest, "commentLanguage" | "promptVersion">;

export type ChangeReader = "reviewer" | "judge";

export type DataBlock = (name: string, body: string) => string;

export interface ReviewerStageRequest {
  readonly base: ReviewerStageBase;
  readonly groups: readonly DiffGroup[];
}

/** `durationMinutes` holds for all sessions together, counted from `start`; `maxToolCalls` holds for each session. */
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
}

/** `number` counts from 1. */
export interface ReviewerJob {
  readonly number: number;
  readonly group: DiffGroup;
  readonly cut?: PartCut;
}

/**
 * `partial`: findings given, but stopped at a limit or left the cut part of the diff unread. `failed`: no findings.
 * `not_started`: the time was up or the model provider stopped first.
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
  readonly notReviewed: readonly NotReviewedFile[];
}

export interface ListBlock {
  readonly text: string;
  readonly omitted: number;
}

export interface ReviewerContextSpec {
  readonly MAX_PATCH_CHARS: number;
  readonly MAX_DISCUSSED_ITEMS: number;
  readonly MAX_DISCUSSED_CHARS: number;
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

export type JudgeLabelFields = JudgeFacts & CountedVerdict & FactSentences & Pick<JudgeOutput, "rationale"> & Scored;

export interface JudgeErrorFields {
  readonly judge_error: string;
  readonly action: Extract<ScoredAction, "stored">;
}

export type JudgedFinding = ReviewerFinding & (JudgeLabelFields | JudgeErrorFields);

export interface FilteredCandidates {
  readonly kept: readonly ReviewerFinding[];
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
