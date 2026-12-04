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

/** A finding of a split review with the number of the part that found it. */
export interface PartFinding {
  readonly part: number;
  readonly finding: ReviewerFinding;
}

export interface DiscussedFinding {
  readonly title: string;
  readonly file: string;
  readonly reason?: string;
}

/** A rule file of the repository root as the reviewer gets it, with the other rule files that have the same text. */
export interface RuleFile {
  readonly name: string;
  readonly sameText: readonly string[];
  readonly text: string;
}

/** A rule file that is tracked at HEAD but was not read, and why. */
export interface SkippedRuleFile {
  readonly name: string;
  readonly reason: string;
}

/**
 * The project's files for the reviewer. `reviewChanged` says that the head commit holds another `REVIEW.md` than the
 * commit of the branch the change goes into, or holds one where that commit has none: the head's file is not in force.
 */
export interface RuleFileSet {
  readonly files: readonly RuleFile[];
  readonly skipped: readonly SkippedRuleFile[];
  readonly reviewChanged: boolean;
}

export type RuleFileText =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: string };

/**
 * What the reviewer of an incremental review is told beside the diff: the last reviewed commit, which is the old side
 * of the diff, and the messages of the commits after it, which are outside data.
 */
export interface ReviewedSince {
  readonly sha: string;
  readonly commitMessages: string;
}

/** A span of lines of a file at the head commit, both ends included, counted from 1. */
export interface LineSpan {
  readonly from: number;
  readonly to: number;
}

/**
 * What a diff cut at the reviewer's input limit leaves out: `lines` is the span of the file at the head commit that
 * holds the new side of the cut part, from its first line not shown to its last changed or context line, or
 * `undefined` when the cut part has no line on the new side. `removedLines` is true when the cut part removes lines,
 * which no tool shows.
 */
export interface UnreadDiff {
  readonly lines: LineSpan | undefined;
  readonly removedLines: boolean;
}

/**
 * The diff of a part that holds one file whose diff is longer than the reviewer's input limit: the file, the limit the
 * diff is cut at, and what the cut leaves out, which the reviewer is told to read with `read_file`.
 */
export interface PartCut extends UnreadDiff {
  readonly path: string;
  readonly limit: number;
}

/**
 * Which part of a split review a reviewer session is: part `number` of `count`, with `cut` when the diff of its one
 * file is cut at the input limit. A review of one part whose diff fits has no part note at all.
 */
export interface ReviewerPart {
  readonly number: number;
  readonly count: number;
  readonly cut?: PartCut;
}

/**
 * What the reviewer is given. `patch` and `changedFiles` are of the files that are reviewed: of the whole change, or
 * with `since` of the commits after the last reviewed one. `skippedFiles` are the changed files that are left out as
 * mechanical: the reviewer is told their paths and rules, never their diff. With `part` the review is split and
 * `patch` is the diff of that part alone, while `changedFiles` still lists every reviewed file.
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

/** What every session of the reviewer flow step gets alike: the request without the diff of a part and the part note. */
export type ReviewerStageBase = Omit<ReviewerRequest, "patch" | "part">;

/** The branch of the review a group of files goes to: the code groups, or the groups of test files. */
export type ReviewGroupKind = "code" | "tests";

export interface ReviewGroup {
  readonly kind: ReviewGroupKind;
  readonly group: DiffGroup;
}

/** The request of the reviewer flow step: what every session gets, and the groups of the diff, one session each. */
export interface ReviewerStageRequest {
  readonly base: ReviewerStageBase;
  readonly groups: readonly ReviewGroup[];
}

/**
 * The limits of the reviewer flow step: at most `parallel` sessions at a time, at most `maxToolCalls` tool calls in
 * each, and `durationMinutes` for all of them together, counted from `start`.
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
  /**
   * The error that stopped the model provider for every later call, such as a ChatGPT plan refusal; asked before each
   * session starts.
   */
  readonly stop?: () => Error | undefined;
}

/** One session of the reviewer flow step, to run: the group, its number from 1, and the cut of its diff, if any. */
export interface ReviewerJob {
  readonly number: number;
  readonly review: ReviewGroup;
  readonly cut?: PartCut;
}

/**
 * How a session of the reviewer flow step ended.
 *
 * - `reviewed`: it gave its findings and read the whole diff of its part.
 * - `partial`: it gave its findings but stopped at a limit, or left the cut part of its diff unread.
 * - `failed`: it gave no findings.
 * - `not_started`: the time of the flow step was up, or the model provider stopped, before it could start.
 */
export type ReviewPartStatus = "reviewed" | "partial" | "failed" | "not_started";

/**
 * Why a changed file was not reviewed: its session `failed`, stopped at the `time_budget` or at a `model_error`, was
 * `not_started`, or left the part of its diff past the input limit unread (`diff_unread`).
 */
export type NotReviewedReason = "failed" | "time_budget" | "model_error" | "not_started" | "diff_unread";

/** A changed file the review did not review, the part it was in and why. */
export interface NotReviewedFile {
  readonly path: string;
  readonly part: number;
  readonly reason: NotReviewedReason;
}

/**
 * One part of the reviewer flow step and how its session ended. `reason` says why a part that is not `reviewed` is
 * not: the limit it stopped at, the error it failed with, or `diff_unread`. `diffCutAt` is there when the diff of the
 * part was cut at the reviewer's input limit of that many characters.
 */
export interface ReviewPart {
  readonly number: number;
  readonly kind: ReviewGroupKind;
  readonly files: readonly string[];
  readonly fit: GroupFit;
  readonly status: ReviewPartStatus;
  readonly reason?: string;
  readonly diffCutAt?: number;
  readonly findings: readonly ReviewerFinding[];
  readonly toolCalls: number;
  readonly steps: number;
}

/**
 * How the slot of one session is made: its status and reason, the reason every file of its part is not reviewed with,
 * or the one file whose cut diff it left unread, the reason the flow step counts as partial, its error, and whether it
 * gave findings.
 */
export interface SlotOutcome {
  readonly status: ReviewPartStatus;
  readonly reason: string | undefined;
  readonly notReviewed?: NotReviewedReason;
  readonly unread?: string | undefined;
  readonly partialReason: PartialReason | undefined;
  readonly error?: string | undefined;
  readonly completed: boolean;
}

/**
 * What one session gave in the pool: its part, the files it did not review, the reason it stopped early when it did,
 * the error it failed with, and whether it gave findings.
 */
export interface ReviewerSlot {
  readonly part: ReviewPart;
  readonly notReviewed: readonly NotReviewedFile[];
  readonly partialReason: PartialReason | undefined;
  readonly error: string | undefined;
  readonly completed: boolean;
}

/**
 * What one run of the reviewer gave. `diffCutAt` is the limit the diff was cut at in the reviewer's input, when it
 * was cut: the reviewer then did not read the whole diff, so the run is not whole, as a partial run is not.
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
 * What the reviewer flow step gave: one part for each session, in the order of the groups, with the findings of all
 * of them in that order in `findings`, and the changed files that were not reviewed. `completed` is true when at
 * least one session gave its findings; `error` is then `undefined`, and otherwise the error of the first session that
 * failed. `partialReason` is the reason of the first part that stopped early, failed or did not start. The usage, the
 * tool calls and the steps are those of all sessions together.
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

/**
 * The result of a review of a change. `parts` are the sessions the reviewer ran, one for each group of the diff, and
 * `notReviewed` the changed files that were not reviewed; a review with such a file is partial.
 */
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

/**
 * What a judged finding carries beside the reviewer's fields: the facts the judge marked, its sentences and its
 * rationale, and what the scorer derived from them, which is the priority, the score and the action. Its `verdict`
 * is the one that counted, and `judge_verdict` the judge's own when that differs.
 */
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

export type CandidateFile = readonly string[] | "missing" | "unreadable";

export type CandidateLines = Pick<Finding, "start_line" | "end_line">;

export type CandidateCheck<F extends CandidateLines> =
  | { readonly kind: "keep"; readonly finding: F; readonly clipped: boolean }
  | { readonly kind: "drop"; readonly reason: DropReason };
