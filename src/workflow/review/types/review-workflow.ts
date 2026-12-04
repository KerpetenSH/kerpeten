import type { SkillUse, SkippedSkill, UnlistedSource } from "@kerpetensh/harness-kit";
import type { ChatGptPlan } from "../../../capability/chatgpt/ChatGptPlan.ts";
import type { KerpetenConfig } from "../../../capability/config/types/config.ts";
import type { ChangedFile } from "../../../capability/git/types/git.ts";
import type { MergeRequest, PlatformKind } from "../../../capability/platform/types/platform.ts";
import type { JudgeStepResult } from "../../../harnesses/judge/types/judge.ts";
import type {
  DiscussedFinding,
  FilteredCandidates,
  JudgedFinding,
  LocalReviewResult,
  ReviewerStage,
} from "../../../harnesses/review/types/review.ts";
import type { ProviderLlm } from "../../../harnesses/types/harnesses.ts";
import type { SkippedFile } from "../../../layer/change/types/change.ts";
import type { CommentPlan, PlannedFinding } from "../../../layer/comment/types/comment.ts";
import type { Logger } from "../../../log/Logger.ts";

/** What one review run is about; run components read its `repo`, `pathEnv` and `log` with `@RunValue`. */
export interface ReviewInput {
  readonly repo: string;
  readonly dryRun: boolean;
  readonly full?: boolean;
  readonly target: ReviewTarget;
  readonly contextFile?: string;
  readonly extraContext?: string;
  readonly group?: string;
  readonly pathEnv: string;
  readonly config: KerpetenConfig;
  readonly configSource: ConfigSource;
  readonly reviewerClient: ProviderLlm;
  readonly judgeClient: ProviderLlm;
  readonly plan?: ChatGptPlan | undefined;
  readonly log: Logger;
}

/**
 * `platform` comes from the `.kerpeten.yml` of the change; it only says where the merge request is read, so a change
 * that names another platform makes its review fail, never weaker.
 */
export interface ReviewTargetInput {
  readonly repo: string;
  readonly pathEnv: string;
  readonly log: Logger;
  readonly mr?: number | undefined;
  readonly base?: string;
  readonly platform: PlatformKind | undefined;
}

export interface ReviewTarget extends ChangeBase {
  readonly mergeRequest: ReviewedMergeRequest | undefined;
}

export interface ReviewTargetResult {
  readonly target: ReviewTarget;
}

/**
 * `from` is `base` for the `.kerpeten.yml` of `targetSha` and `change` when the review took the file of the change;
 * `changed` says whether the change sets something other than that commit.
 */
export interface ConfigSource {
  readonly from: "base" | "change";
  readonly targetSha: string;
  readonly changed: boolean;
  readonly reason?: string;
}

export interface ReviewedMergeRequest extends MergeRequest {
  readonly tenant: string;
}

export type FullFallbackReason =
  | "account_unknown"
  | "other_account"
  | "not_whole"
  | "commit_missing"
  | "not_ancestor"
  | "base_moved";

/** When `fromSha` of an incremental scope is the head commit, nothing came after it and nothing was reviewed. */
export type ReviewScope =
  | { readonly kind: "full"; readonly fallback?: FullFallbackReason; readonly lastReviewedSha?: string }
  | { readonly kind: "incremental"; readonly fromSha: string };

/**
 * `fromSha` is the base of the change for a full review and the last reviewed commit for an incremental one; everything
 * here is of the range from it to the head commit.
 */
export interface ReviewedChange {
  readonly scope: ReviewScope;
  readonly fromSha: string;
  readonly patch: string;
  readonly files: readonly ChangedFile[];
  readonly changedFiles: readonly string[];
  readonly skippedFiles: readonly SkippedFile[];
  readonly commitMessages: string;
}

/**
 * `unwritten` is there when the review was to write its comments: one line for each comment that could not be written,
 * or one line that says why none was written.
 */
export interface ReviewResult extends Omit<LocalReviewResult, "findings"> {
  readonly findings: readonly PlannedFinding[];
  readonly scope: ReviewScope;
  readonly mergeRequest?: ReviewedMergeRequest;
  readonly commentPlan?: CommentPlan;
  readonly unwritten?: readonly string[];
  readonly skills?: SkillReport;
}

export interface SkillReport {
  readonly uses: readonly SkillUse[];
  readonly skipped: readonly SkippedSkill[];
  readonly unlisted: readonly UnlistedSource[];
}

export interface CommentWrite {
  readonly plan: CommentPlan | undefined;
  readonly failures: readonly string[];
}

/** A basis without `scope` is of the whole change. */
export interface ReportBasis {
  readonly baseSha: string;
  readonly headSha: string;
  readonly changedFiles: readonly string[];
  readonly skippedFiles: readonly SkippedFile[];
  readonly promptVersion: string;
  readonly mergeRequest?: ReviewedMergeRequest;
  readonly scope?: ReviewScope;
}

export type ReportHead = Pick<
  ReviewResult,
  | "baseSha"
  | "headSha"
  | "changedFiles"
  | "skippedFiles"
  | "dropped"
  | "clipped"
  | "promptVersion"
  | "mergeRequest"
  | "scope"
>;

export interface ReviewOutcome {
  readonly review: ReviewerStage;
  readonly candidates: FilteredCandidates;
  readonly judged: JudgeStepResult | undefined;
  readonly findings: readonly JudgedFinding[];
  readonly commentPlan: CommentPlan | undefined;
  readonly commentWrite: CommentWrite | undefined;
  readonly skills: SkillReport;
}

/**
 * `targetSha` is the commit of the branch the change goes into, as it was given; `baseSha` is where the change left
 * that branch, the commit the diff starts from.
 */
export interface ChangeBase {
  readonly targetSha: string;
  readonly baseSha: string;
}

export interface ReviewChange extends ReportBasis {
  readonly targetSha: string;
  readonly start: number;
  readonly patch: string;
  readonly files: readonly ChangedFile[];
  readonly title: string;
  readonly description: string;
  readonly known: readonly DiscussedFinding[];
  readonly extraContext?: string;
  readonly judgePromptVersion: string;
}
