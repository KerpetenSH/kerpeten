import type { ChatGptPlan } from "../../../capability/chatgpt/ChatGptPlan.ts";
import type { ConfigResult, KerpetenConfig } from "../../../capability/config/types/config.ts";
import type { MergeRequestState, PlatformKind } from "../../../capability/platform/types/platform.ts";
import type { NotReviewedReason, ReviewGroupKind, ReviewPartStatus } from "../../../harnesses/review/types/review.ts";
import type { ProviderLlm, UsageEntry } from "../../../harnesses/types/harnesses.ts";
import type { SkipRule } from "../../../layer/change/types/change.ts";
import type { GroupFit } from "../../../layer/change/types/group.ts";
import type { PlannedFinding } from "../../../layer/comment/types/comment.ts";
import type { ConfigSource, FullFallbackReason, ReviewScope } from "../../review/types/review-workflow.ts";

/**
 * `mrFlag` is the number `--mr` gives; the review's own `mr` is added after it, from the flag or from the CI
 * environment.
 */
export interface ReviewFlags {
  readonly dryRun: boolean;
  readonly full: boolean;
  readonly base?: string;
  readonly mrFlag?: number;
  readonly contextFile?: string;
  readonly extraContext?: string;
  readonly group: string;
  readonly json: boolean;
}

export interface MergeRequestJson {
  readonly tenant: string;
  readonly platform: { readonly kind: PlatformKind; readonly host: string };
  readonly project: { readonly id: string };
  readonly mr: number;
  readonly title: string;
  readonly state: MergeRequestState;
  readonly head_sha: string;
  readonly base_sha: string;
}

export interface LineCommentJson {
  readonly file: string;
  readonly start_line: number;
  readonly end_line: number;
  readonly body: string;
  readonly comment_ref?: string;
}

export interface SummaryCommentJson {
  readonly body: string;
  readonly comment_ref?: string;
}

export interface CommentPlanJson {
  readonly line_comments: readonly LineCommentJson[];
  readonly summary: SummaryCommentJson;
}

/**
 * Uses the names of the backend's run record; a `reviewed_from_sha` equal to the head commit means nothing was new and
 * nothing was reviewed.
 */
export interface ReviewScopeJson {
  readonly review_scope: ReviewScope["kind"];
  readonly reviewed_from_sha?: string;
  readonly full_fallback_reason?: FullFallbackReason;
}

export interface SkippedFileJson {
  readonly file: string;
  readonly rule: SkipRule;
  readonly pattern?: string;
}

/**
 * `diff_cut_at` is there when the diff of the part's one file was cut at the reviewer's input limit, and is that limit
 * in characters.
 */
export interface ReviewPartJson {
  readonly part: number;
  readonly kind: ReviewGroupKind;
  readonly files: readonly string[];
  readonly fit: GroupFit;
  readonly status: ReviewPartStatus;
  readonly reason?: string;
  readonly diff_cut_at?: number;
  readonly findings: number;
}

export interface NotReviewedFileJson {
  readonly file: string;
  readonly part: number;
  readonly reason: NotReviewedReason;
}

export interface SkillJson {
  readonly id: string;
  readonly origin: string;
  readonly digest?: string;
  readonly read: boolean;
  readonly closed?: string;
}

export interface UnlistedSkillSourceJson {
  readonly origin: string;
  readonly reason: string;
}

export interface SkippedSkillJson {
  readonly origin: string;
  readonly path: string;
  readonly reason: string;
}

/**
 * `from` is `base` for the `.kerpeten.yml` of `base_commit` and `change` for the file of the change; with `from: base`
 * the settings of the change are not in force.
 */
export interface ConfigJson {
  readonly file: string;
  readonly from: "base" | "change";
  readonly base_commit: string;
  readonly change_differs: boolean;
  readonly reason?: string;
}

/**
 * A review with a file in `not_reviewed_files` is partial; `skills`, `skipped_skills` and `unlisted_skill_sources` are
 * there all three or not at all.
 */
export interface ReviewJson extends ReviewScopeJson {
  readonly merge_request?: MergeRequestJson;
  readonly config: ConfigJson;
  readonly parts: readonly ReviewPartJson[];
  readonly not_reviewed_files: readonly NotReviewedFileJson[];
  readonly skipped_files: readonly SkippedFileJson[];
  readonly skills?: readonly SkillJson[];
  readonly skipped_skills?: readonly SkippedSkillJson[];
  readonly unlisted_skill_sources?: readonly UnlistedSkillSourceJson[];
  readonly findings: readonly PlannedFinding[];
  readonly comment_plan?: CommentPlanJson;
  readonly usage: readonly UsageEntry[];
}

export type ReviewLocation =
  | {
      readonly ok: true;
      readonly repo: string;
      readonly pathEnv: string;
      readonly changeConfig: ConfigResult;
    }
  | { readonly ok: false; readonly problems: readonly string[] };

export interface ReviewModels {
  readonly reviewerClient: ProviderLlm;
  readonly judgeClient: ProviderLlm;
  readonly plan: ChatGptPlan | undefined;
}

export type ModelPreparation =
  | { readonly ok: true; readonly models: ReviewModels }
  | { readonly ok: false; readonly problems: readonly string[] };

export type ChosenConfig =
  | { readonly ok: true; readonly config: KerpetenConfig; readonly hash: string; readonly source: ConfigSource }
  | { readonly ok: false; readonly problems: readonly string[] };
