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
 * What the `review` command line asks for: the input of the review command workflow. `mrFlag` is the number `--mr`
 * gives; the review's own `mr` is added after it, from the flag or from the CI environment.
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

/** The merge request of a review in the JSON output: whose review of what it is. */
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

/**
 * A line comment of the comment plan in the JSON output: where it would be written, and its whole text. A comment
 * that was written has its ref as `comment_ref`.
 */
export interface LineCommentJson {
  readonly file: string;
  readonly start_line: number;
  readonly end_line: number;
  readonly body: string;
  readonly comment_ref?: string;
}

/** The summary comment of the comment plan in the JSON output: its whole text, and its ref as `comment_ref` when it was written. */
export interface SummaryCommentJson {
  readonly body: string;
  readonly comment_ref?: string;
}

/**
 * The comment plan in the JSON output: what a posted review would write to the merge request. For a review that
 * wrote its comments it is what was written: the line comments are the written ones.
 */
export interface CommentPlanJson {
  readonly line_comments: readonly LineCommentJson[];
  readonly summary: SummaryCommentJson;
}

/**
 * The scope of a review in the JSON output, under the names the run record of the backend uses. `review_scope` is
 * always there. `reviewed_from_sha` is the last reviewed commit of an incremental review, the one its diff starts
 * from; when it is the head commit, nothing was new and nothing was reviewed. `full_fallback_reason` is there when a
 * review that could have been incremental covers the whole change, and says why.
 */
export interface ReviewScopeJson {
  readonly review_scope: ReviewScope["kind"];
  readonly reviewed_from_sha?: string;
  readonly full_fallback_reason?: FullFallbackReason;
}

/**
 * A changed file the review skipped as mechanical, in the JSON output: its path, its rule and, for the rule `ignore`,
 * the glob of the project's `ignore` list that matched.
 */
export interface SkippedFileJson {
  readonly file: string;
  readonly rule: SkipRule;
  readonly pattern?: string;
}

/**
 * One part of the reviewer flow step in the JSON output: its number from 1, whether it held code or test files, its
 * files, how its diff stood to the group budget and the input limit, how its session ended and how many findings it
 * gave. `reason` says why a part is not `reviewed`; `diff_cut_at` is there when the diff of its one file was cut at
 * the reviewer's input limit, and is that limit in characters.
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

/** A changed file the review did not review, in the JSON output: its path, its part and why. */
export interface NotReviewedFileJson {
  readonly file: string;
  readonly part: number;
  readonly reason: NotReviewedReason;
}

/**
 * A skill of the review in the JSON output: its id, its origin, the digest of its `SKILL.md` when it is known,
 * whether a model read a file of it, and as `closed` the reason it was closed when one of its files failed its check.
 */
export interface SkillJson {
  readonly id: string;
  readonly origin: string;
  readonly digest?: string;
  readonly read: boolean;
  readonly closed?: string;
}

/** A source of skills that could not list them, in the JSON output: its origin and the message of its failure. */
export interface UnlistedSkillSourceJson {
  readonly origin: string;
  readonly reason: string;
}

/** A skill the review found and left out, in the JSON output: its origin, its path there and the reason. */
export interface SkippedSkillJson {
  readonly origin: string;
  readonly path: string;
  readonly reason: string;
}

/**
 * Where the configuration of a review came from, in the JSON output. `from` is `base` for the `.kerpeten.yml` of
 * `base_commit`, the commit of the branch the change goes into, and `change` for the file of the change, which a
 * review takes when that commit has none it can use; `reason` then says why. `change_differs` says whether the change
 * holds other settings than that commit; with `from: base` they are not in force.
 */
export interface ConfigJson {
  readonly file: string;
  readonly from: "base" | "change";
  readonly base_commit: string;
  readonly change_differs: boolean;
  readonly reason?: string;
}

/**
 * The JSON output of a review, with its scope. `skipped_files` is always there, and empty when no changed file was
 * skipped. `parts` are the reviewer sessions, one for each group of the diff, and `not_reviewed_files` the changed
 * files the review did not review; both are always there, and a review with a file in `not_reviewed_files` is
 * partial. `skills`, `skipped_skills` and `unlisted_skill_sources` are there, all three, when the review listed a
 * skill, left one out or could not list a source, and none is there otherwise. `config` says where the configuration
 * of the review came from.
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

/**
 * Where a review runs: its repository, the `PATH` its tools get, and the `.kerpeten.yml` of the change as the working
 * copy holds it, read and checked.
 */
export type ReviewLocation =
  | {
      readonly ok: true;
      readonly repo: string;
      readonly pathEnv: string;
      readonly changeConfig: ConfigResult;
    }
  | { readonly ok: false; readonly problems: readonly string[] };

/** The two model clients of a review, and the ChatGPT plan they count against when they do. */
export interface ReviewModels {
  readonly reviewerClient: ProviderLlm;
  readonly judgeClient: ProviderLlm;
  readonly plan: ChatGptPlan | undefined;
}

export type ModelPreparation =
  | { readonly ok: true; readonly models: ReviewModels }
  | { readonly ok: false; readonly problems: readonly string[] };

/** The configuration a review uses, with its hash and where it came from, or the problems that stop the review. */
export type ChosenConfig =
  | { readonly ok: true; readonly config: KerpetenConfig; readonly hash: string; readonly source: ConfigSource }
  | { readonly ok: false; readonly problems: readonly string[] };
