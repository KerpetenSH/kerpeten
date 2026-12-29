import type { SkillCatalog, SkillUse, SkippedSkill, ToolClass, UnlistedSource } from "@kerpetensh/harness-kit";
import type { BackendAccess, CentralSettings, RememberedFinding } from "../../../capability/backend/types/backend.ts";
import type { ChatGptPlan } from "../../../capability/chatgpt/ChatGptPlan.ts";
import type { ExtraReview, KerpetenConfig } from "../../../capability/config/types/config.ts";
import type { ChangedFile } from "../../../capability/git/types/git.ts";
import type { LeftOutMcpTool, McpToolUse } from "../../../capability/mcp/types/mcp.ts";
import type {
  MergeRequest,
  PlatformComment,
  PlatformKind,
  PlatformReaction,
} from "../../../capability/platform/types/platform.ts";
import type { GuideOutcome, ReviewGuide } from "../../../harnesses/guide/types/guide.ts";
import type { JudgeStepOptions, JudgeStepResult } from "../../../harnesses/judge/types/judge.ts";
import type { ConsolidatedCandidates, SameDefects } from "../../../harnesses/review/types/consolidate.ts";
import type {
  Candidates,
  DiscussedFinding,
  JudgedFinding,
  LocalReviewResult,
  ReviewComment,
  ReviewerStage,
  ReviewerStageOptions,
  ReviewerStageRequest,
} from "../../../harnesses/review/types/review.ts";
import type { ProviderLlm, UsageEntry } from "../../../harnesses/types/harnesses.ts";
import type { SkippedFile } from "../../../layer/change/types/change.ts";
import type {
  CommentPlan,
  ExtraReviewReport,
  FindingMark,
  JudgedExtraReview,
  JudgedExtraReviews,
  KnownFinding,
  LineWriteInput,
  PlannedFinding,
  WrittenComment,
} from "../../../layer/comment/types/comment.ts";
import type { Logger } from "../../../log/Logger.ts";

/** Run components read its `repo`, `pathEnv` and `log` with `@Use(RunKeys.*)`. */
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
  /** There when a backend is set. */
  readonly central?: Central | undefined;
  readonly reviewerClient: ProviderLlm;
  readonly judgeClient: ProviderLlm;
  /** There when the guide is on: the model of `models.guide`, or the reviewer's. */
  readonly guideClient?: ProviderLlm | undefined;
  /** There when the configuration has extra reviews. */
  readonly extraClients?: ExtraClients | undefined;
  readonly plan?: ChatGptPlan | undefined;
  readonly log: Logger;
}

/** The models of the normal review again, for the extra reviews: a provider that stops these stops no other call. */
export interface ExtraClients {
  readonly reviewer: ProviderLlm;
  readonly judge: ProviderLlm;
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
 * `organization` when only the backend gave settings; `changed` says whether the change sets something other than that
 * commit.
 */
export interface ConfigSource {
  readonly from: "base" | "change" | "organization";
  readonly targetSha: string;
  readonly changed: boolean;
  readonly reason?: string;
  readonly organization?: OrganizationSettings;
}

/** How the backend took part in the settings; `ignored` are the paths of the repository that it has locked. */
export interface OrganizationSettings {
  readonly mode: CentralSettings["enforcement_mode"];
  readonly ignored: readonly string[];
}

/** What the organization sets, with the backend its skills are read from. */
export interface Central extends CentralSettings {
  readonly access: BackendAccess;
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
  readonly thumbsDownsUnread?: string;
  readonly memoryProblem?: string;
  /** There only when the guide is on. */
  readonly guide?: ReportedGuide;
  /** There only when extra reviews ran. */
  readonly extraReviews?: readonly ExtraReviewReport[];
}

/**
 * A Kerpeten line comment of the merge request with at least one 👎. `fingerprint` is missing on a version 1 marker;
 * `reason` holds the replies of people. Title, reason and reactions are outside data.
 */
export interface ThumbedComment {
  readonly ref: string;
  readonly file: string;
  readonly fingerprint?: string;
  readonly title: string;
  readonly reason?: string;
  readonly reactions: readonly PlatformReaction[];
}

export interface OwnLineComment {
  readonly comment: PlatformComment;
  readonly mark: FindingMark;
}

/** The findings the team turned down on earlier merge requests; `problem` says that the backend left some out. */
export interface KnownMemory {
  readonly known: readonly RememberedFinding[];
  readonly problem?: string;
}

export interface KnownMemoryResult {
  readonly memory: KnownMemory | undefined;
}

export interface KnownMemoryNeeds {
  readonly mergeRequest: ReviewedMergeRequest | undefined;
  readonly reviewed: ReviewedChange;
  readonly log: Logger;
}

/** `problem` says why the 👎 of `unread` Kerpeten line comments could not be read. */
export interface ThumbsDownRead {
  readonly thumbed: readonly ThumbedComment[];
  readonly unread: number;
  readonly problem?: string;
}

/** `commentRef` is the guide comment the review wrote or updated. */
export type ReportedGuide =
  | { readonly kind: "guide"; readonly guide: ReviewGuide; readonly commentRef?: string }
  | { readonly kind: "skipped"; readonly reason: string };

/** `toolsOff` says why the run offered no MCP tool, when it turned them off. */
export interface SkillReport {
  readonly uses: readonly SkillUse[];
  readonly skipped: readonly SkippedSkill[];
  readonly unlisted: readonly UnlistedSource[];
  readonly servers: readonly McpServerReport[];
  readonly toolsOff?: string;
}

/**
 * A configured MCP server: whether it connected, how many skills it gave and, when it was left out or could not list
 * its skills, why. `tools` and `toolsLeftOut` are there only when its configuration names `tools`.
 */
export interface McpServerReport {
  readonly name: string;
  readonly connected: boolean;
  readonly skills: number;
  readonly reason?: string;
  readonly tools?: readonly McpToolUse[];
  readonly toolsLeftOut?: readonly LeftOutMcpTool[];
}

export interface CommentWrite {
  readonly plan: CommentPlan | undefined;
  readonly failures: readonly string[];
  readonly guideRef?: string;
}

/**
 * `commit` is the last commit of the merge request; `basis.headSha` is the commit the plan is of. `summaries` and
 * `guides` are the comments of these kinds that are there already.
 */
export interface CommentPublication {
  readonly plan: CommentPlan;
  readonly basis: Omit<LineWriteInput, "plan" | "results">;
  readonly mergeRequest: ReviewedMergeRequest;
  readonly commit: string;
  readonly summaries: readonly string[];
  readonly guides: readonly string[];
  readonly guide?: GuideOutcome | undefined;
  readonly log: Logger;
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
  readonly auditUsage?: UsageEntry;
  readonly guide?: GuideOutcome | undefined;
  readonly guideUsage?: UsageEntry | undefined;
  readonly known?: readonly KnownFinding[] | undefined;
  readonly thumbsDowns?: ThumbsDownRead | undefined;
  readonly memory?: KnownMemory | undefined;
  readonly review: ReviewerStage;
  readonly consolidated: ConsolidatedCandidates;
  readonly judged?: JudgeStepResult | undefined;
  readonly findings: readonly JudgedFinding[];
  readonly commentPlan?: CommentPlan | undefined;
  readonly commentWrite?: CommentWrite | undefined;
  readonly extras?: ExtraReviewsOutcome | undefined;
  readonly skills: SkillReport;
  readonly judgeClient: Pick<ProviderLlm, "provider" | "model">;
}

export interface ReviewTargetStepNeeds {
  readonly mergeRequest: ReviewedMergeRequest | undefined;
  readonly base?: string | undefined;
}

export interface WrittenCommentNeeds {
  readonly mergeRequest: ReviewedMergeRequest | undefined;
  readonly dryRun: boolean;
  readonly log: Logger;
}

export interface ReviewScopeNeeds {
  readonly change: ReviewChange;
  readonly mergeRequest: ReviewedMergeRequest | undefined;
  readonly written?: readonly WrittenComment[] | undefined;
  readonly full?: boolean | undefined;
  readonly config: KerpetenConfig;
  readonly log: Logger;
}

export interface SkillStepNeeds {
  readonly central?: Central | undefined;
  readonly change: ReviewChange;
  readonly config: KerpetenConfig;
  readonly log: Logger;
}

export interface McpToolStepNeeds {
  readonly config: KerpetenConfig;
  readonly configSource: ConfigSource;
  readonly log: Logger;
}

export interface ReviewerStepNeeds {
  readonly central?: Central | undefined;
  readonly config: KerpetenConfig;
  readonly reviewerClient: ProviderLlm;
  readonly judgeClient: ProviderLlm;
  readonly log: Logger;
  readonly change: ReviewChange;
  readonly reviewed: ReviewedChange;
  readonly plan?: ChatGptPlan | undefined;
  readonly skillList: SkillCatalog;
  readonly mcpTools: readonly ToolClass[];
  readonly comments?: readonly ReviewComment[] | undefined;
  readonly thumbsDowns?: ThumbsDownRead | undefined;
  readonly memory?: KnownMemory | undefined;
}

/** How the normal review called its reviewer, so that an extra review can do the same with a prompt of its own. */
export interface ReviewerCall {
  readonly request: ReviewerStageRequest;
  readonly options: ReviewerStageOptions;
}

export interface CandidateStepNeeds {
  readonly review: ReviewerStage;
  readonly thumbsDowns?: ThumbsDownRead | undefined;
  readonly memory?: KnownMemory | undefined;
  readonly log: Logger;
}

export interface ConsolidateStepNeeds {
  readonly change: ReviewChange;
  readonly candidates: Candidates;
  readonly config: KerpetenConfig;
  readonly judgeClient: ProviderLlm;
  readonly log: Logger;
  readonly plan?: ChatGptPlan | undefined;
}

export interface JudgeStepNeeds {
  readonly config: KerpetenConfig;
  readonly judgeClient: ProviderLlm;
  readonly log: Logger;
  readonly consolidated: ConsolidatedCandidates;
  readonly change: ReviewChange;
  readonly plan?: ChatGptPlan | undefined;
  readonly review: ReviewerStage;
  readonly judgeWindow: number;
  readonly mcpTools: readonly ToolClass[];
}

export interface ScoreStepNeeds extends Pick<ReviewerStepNeeds, "reviewerClient" | "change" | "plan" | "log"> {
  readonly judgeDeadline?: number;
  readonly review: ReviewerStage;
  readonly consolidated: ConsolidatedCandidates;
  readonly judged?: JudgeStepResult | undefined;
  readonly config: KerpetenConfig;
}

export interface ExtraPipelineNeeds {
  readonly config: KerpetenConfig;
  readonly change: ReviewChange;
  readonly extraClients?: ExtraClients | undefined;
  readonly reviewerCall: ReviewerCall;
  readonly judgeWindow: number;
  readonly mcpTools: readonly ToolClass[];
  readonly thumbsDowns?: ThumbsDownRead | undefined;
  readonly memory?: KnownMemory | undefined;
  readonly findings: readonly JudgedFinding[];
  readonly plan?: ChatGptPlan | undefined;
  readonly log: Logger;
}

export interface ExtraReviewerStepNeeds extends Pick<ExtraPipelineNeeds, "extraClients" | "plan" | "log"> {
  readonly item: ExtraReview;
  readonly reviewerCall: ReviewerCall;
}

/** What the reviewer of an extra review gave, before the judge. `error` is what it threw; the rest is then missing. */
export interface ExtraReviewRun {
  readonly review: ExtraReview;
  readonly stage?: ReviewerStage | undefined;
  readonly candidates?: Candidates | undefined;
  readonly known?: readonly KnownFinding[] | undefined;
  readonly error?: string | undefined;
}

export interface ExtraJudgeStepNeeds
  extends Pick<ExtraPipelineNeeds, "config" | "extraClients" | "judgeWindow" | "mcpTools" | "plan" | "log"> {
  readonly extraRuns: readonly ExtraReviewRun[];
}

/** What the extra reviews gave together; `extraFindings` have their places for a review that plans no comment. */
export interface ExtraReviewsOutcome {
  readonly extraRuns: readonly ExtraReviewRun[];
  readonly extraJudged: ExtraJudgeUse | undefined;
  readonly extraReviews: JudgedExtraReviews;
  readonly extraFindings: readonly PlannedFinding[];
  readonly duplicateUsage: SameDefects["usage"];
}

export type ExtraJudgeUse = Pick<JudgeStepResult, "usage" | "toolCalls">;

export interface ExtraDuplicateStepNeeds
  extends Pick<ExtraPipelineNeeds, "config" | "change" | "extraClients" | "findings" | "plan" | "log"> {
  readonly judgedExtras: readonly JudgedExtraReview[];
}

export type JudgeStepOptionNeeds = Pick<JudgeStepNeeds, "config" | "log" | "judgeWindow" | "mcpTools"> &
  Pick<JudgeStepOptions, "llm" | "now"> & { readonly stop?: JudgeStepOptions["stop"] };

export interface GuideStepNeeds {
  readonly config: KerpetenConfig;
  readonly guideClient?: ProviderLlm | undefined;
  readonly mergeRequest: ReviewedMergeRequest | undefined;
  readonly change: ReviewChange;
  readonly reviewed: ReviewedChange;
  readonly review: ReviewerStage;
  readonly findings: readonly JudgedFinding[];
  readonly plan?: ChatGptPlan | undefined;
  readonly log: Logger;
}

export interface GuideStepResult {
  readonly guide: GuideOutcome;
  readonly guideUsage?: UsageEntry;
}

export interface CommentPlanNeeds {
  readonly written?: readonly WrittenComment[] | undefined;
  readonly change: ReviewChange;
  readonly reviewed: ReviewedChange;
  readonly config: KerpetenConfig;
  readonly configSource: ConfigSource;
  readonly review: ReviewerStage;
  readonly judged?: JudgeStepResult | undefined;
  readonly findings: readonly JudgedFinding[];
  readonly known: readonly KnownFinding[];
  readonly extras?: Pick<ExtraReviewsOutcome, "extraReviews"> | undefined;
  readonly dryRun: boolean;
  readonly plan?: ChatGptPlan | undefined;
  readonly log: Logger;
}

export interface CommentWriteNeeds {
  readonly commentPlan?: CommentPlan | undefined;
  readonly mergeRequest: ReviewedMergeRequest | undefined;
  readonly written?: readonly WrittenComment[] | undefined;
  readonly change: ReviewChange;
  readonly reviewed: ReviewedChange;
  readonly review: ReviewerStage;
  readonly judged?: JudgeStepResult | undefined;
  readonly findings: readonly JudgedFinding[];
  readonly guide?: GuideOutcome | undefined;
  readonly dryRun: boolean;
  readonly config: KerpetenConfig;
  readonly configSource: ConfigSource;
  readonly plan?: ChatGptPlan | undefined;
  readonly log: Logger;
}

export interface CommentPipelineNeeds extends CommentPlanNeeds {
  readonly mergeRequest: ReviewedMergeRequest;
  readonly written: readonly WrittenComment[];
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
