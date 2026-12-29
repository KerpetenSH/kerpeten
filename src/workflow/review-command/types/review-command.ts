import type { ChatGptPlan } from "../../../capability/chatgpt/ChatGptPlan.ts";
import type { ConfigResult, KerpetenConfig } from "../../../capability/config/types/config.ts";
import type { MergeRequestState, PlatformKind } from "../../../capability/platform/types/platform.ts";
import type { GuideFinding, GuideStage, GuideStop } from "../../../harnesses/guide/types/guide.ts";
import type { NotReviewedReason, ReviewPartStatus } from "../../../harnesses/review/types/review.ts";
import type { ProviderLlm, UsageEntry } from "../../../harnesses/types/harnesses.ts";
import type { SkipRule } from "../../../layer/change/types/change.ts";
import type { GroupFit } from "../../../layer/change/types/group.ts";
import type { ExtraReviewCounts, ExtraReviewReport, PlannedFinding } from "../../../layer/comment/types/comment.ts";
import type {
  ConfigSource,
  ExtraClients,
  FullFallbackReason,
  OrganizationSettings,
  ReviewScope,
} from "../../review/types/review-workflow.ts";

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

/** Uses the names of the backend's run record. */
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

export interface ReviewPartJson {
  readonly part: number;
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

/** `tools` and `tools_left_out` are there only when the server's configuration names `tools`. */
export interface McpServerJson {
  readonly name: string;
  readonly connected: boolean;
  readonly skills: number;
  readonly reason?: string;
  readonly tools?: readonly McpToolJson[];
  readonly tools_left_out?: readonly McpToolLeftOutJson[];
}

export interface McpToolJson {
  readonly name: string;
  readonly calls: number;
}

export interface McpToolLeftOutJson {
  readonly name: string;
  readonly reason: string;
}

export interface SkippedSkillJson {
  readonly origin: string;
  readonly path: string;
  readonly reason: string;
}

/** `findings` is the sum of `counts`. */
export interface ExtraReviewJson {
  readonly name: string;
  readonly status: ExtraReviewReport["status"];
  readonly reviewer_reason?: string;
  readonly judge_reason?: string;
  readonly error?: string;
  readonly findings: number;
  readonly counts: ExtraReviewCounts;
}

export interface ConfigJson {
  readonly file: string;
  readonly from: ConfigSource["from"];
  readonly base_commit: string;
  readonly change_differs: boolean;
  readonly organization?: OrganizationSettings;
  readonly reason?: string;
}

/** `skills`, `skipped_skills` and `unlisted_skill_sources` are there all three or not at all; `mcp_servers` only with servers. */
export interface ReviewJson extends ReviewScopeJson {
  readonly merge_request?: MergeRequestJson;
  readonly config: ConfigJson;
  readonly parts: readonly ReviewPartJson[];
  readonly not_reviewed_files: readonly NotReviewedFileJson[];
  readonly skipped_files: readonly SkippedFileJson[];
  readonly skills?: readonly SkillJson[];
  readonly skipped_skills?: readonly SkippedSkillJson[];
  readonly unlisted_skill_sources?: readonly UnlistedSkillSourceJson[];
  readonly mcp_servers?: readonly McpServerJson[];
  /** There only when extra reviews ran. */
  readonly extra_reviews?: readonly ExtraReviewJson[];
  readonly findings: readonly PlannedFinding[];
  readonly comment_plan?: CommentPlanJson;
  readonly thumbs_downs_unread?: string;
  readonly known_findings_problem?: string;
  readonly guide?: GuideJson;
  readonly usage: readonly UsageEntry[];
}

/** The guide of the review, or why it was not written; `comment_ref` is the comment it was written to. */
export type GuideJson =
  | {
      readonly head: string;
      readonly summary: string;
      readonly stages: readonly GuideStage[];
      readonly stops: readonly GuideStop[];
      readonly mechanical: readonly SkippedFileJson[];
      readonly not_reviewed: readonly string[];
      readonly other_findings: readonly GuideFinding[];
      readonly comment_ref?: string;
    }
  | { readonly skipped: string };

export type ReviewLocation =
  | {
      readonly ok: true;
      readonly repo: string;
      readonly pathEnv: string;
      readonly changeConfig: ConfigResult;
      /** The text of the `.kerpeten.yml` in the working copy; missing when there is none that can be read. */
      readonly changeText?: string;
    }
  | { readonly ok: false; readonly problems: readonly string[] };

export interface ReviewModels {
  readonly reviewerClient: ProviderLlm;
  readonly judgeClient: ProviderLlm;
  /** There when the guide is on. */
  readonly guideClient?: ProviderLlm;
  /** There when the configuration has extra reviews. */
  readonly extraClients?: ExtraClients;
  readonly plan: ChatGptPlan | undefined;
}

export type ModelPreparation =
  | { readonly ok: true; readonly models: ReviewModels }
  | { readonly ok: false; readonly problems: readonly string[] };

export type ChosenConfig =
  | { readonly ok: true; readonly config: KerpetenConfig; readonly hash: string; readonly source: ConfigSource }
  | { readonly ok: false; readonly problems: readonly string[] };

/** The `.kerpeten.yml` of the working copy; without `changeText` it could not be read and `changeConfig` says why. */
export interface ChangeSettings {
  readonly changeConfig: ConfigResult;
  readonly changeText: string | undefined;
}

/** The `.kerpeten.yml` of a commit as text; `missing` says that the commit has none. */
export type BaseText =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly missing: boolean; readonly errors: readonly string[] };

export interface OverCentral {
  readonly config: ConfigResult;
  readonly organization: OrganizationSettings;
}
