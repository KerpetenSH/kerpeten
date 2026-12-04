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

/**
 * What one review run is about, and what belongs to that run alone: its configuration, its two model clients and its
 * log. It is also the values of the run: run components read `repo`, `pathEnv` and `log` with `@RunValue`. With
 * `dryRun` a review of a merge request writes nothing to it; without it the review writes its comments. With `full`
 * a review of a merge request covers its whole change, also when an earlier run left a last reviewed commit; a review
 * of no merge request always does. `plan` is the ChatGPT plan the models of the run count against, when they do: once
 * it refused a request, the review has no result, so it plans and writes no comment.
 *
 * `target` is what the target workflow found before: the merge request the review is of, when it is of one, and the
 * commit of the branch the change goes into with the commit the change left it at. `config` is
 * the configuration of that commit, or of the change when that commit has no usable one, and `configSource` says
 * which.
 */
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
 * What the target workflow starts from: the repository, the `PATH` of its tools and the log, the merge request number
 * of `--mr` or of the CI environment, the revision of `--base`, and the platform the `.kerpeten.yml` of the change
 * names. That key is the one setting the change gives in a review that has a configuration at its base commit: it only
 * says where the merge request is read, so a change that names another platform makes its review fail, never weaker.
 */
export interface ReviewTargetInput {
  readonly repo: string;
  readonly pathEnv: string;
  readonly log: Logger;
  readonly mr?: number | undefined;
  readonly base?: string;
  readonly platform: PlatformKind | undefined;
}

/** What the target workflow finds: the merge request the review is of, when it is of one, and the two commits of the change. */
export interface ReviewTarget extends ChangeBase {
  readonly mergeRequest: ReviewedMergeRequest | undefined;
}

/** The result of the target workflow, which joins the state of the review command. */
export interface ReviewTargetResult {
  readonly target: ReviewTarget;
}

/**
 * Where the configuration of a review came from. `from` is `base` when it is the `.kerpeten.yml` of the commit of the
 * branch the change goes into, `targetSha`, and `change` when that commit has no usable file and the review took the
 * file of the change; `reason` then says why. `changed` says whether the change holds other settings than that commit:
 * a file that differs in what it sets, one only the change has, or one that does not parse. Text that sets the same,
 * such as another comment or another order of keys, is no change.
 */
export interface ConfigSource {
  readonly from: "base" | "change";
  readonly targetSha: string;
  readonly changed: boolean;
  readonly reason?: string;
}

/** The merge request a review is of, with the tenant it is reviewed for: together they say whose review of what it is. */
export interface ReviewedMergeRequest extends MergeRequest {
  readonly tenant: string;
}

/**
 * Why a review of a merge request that was reviewed before covers the whole change again, and not only the commits
 * after the last reviewed one:
 *
 * - `account_unknown`: the account the review runs as could not be read, so no summary comment is known to be its own.
 *   A job of GitHub Actions that runs with the token of its workflow is not such a case: its account is known by
 *   name.
 * - `other_account`: summary comments of Kerpeten are on the merge request, and none was written by the account of
 *   the run. Somebody else's comment never makes a review skip commits.
 * - `not_whole`: the last run did not review everything, so its summary names the base of the change.
 * - `commit_missing`: the last reviewed commit is not in the local repository. Nothing is fetched.
 * - `not_ancestor`: the last reviewed commit is no ancestor of the head commit, as after a rebase or a force-push.
 * - `base_moved`: the base branch was merged into the branch after the last reviewed commit, so the diff from that
 *   commit would hold the commits of the base branch.
 */
export type FullFallbackReason =
  | "account_unknown"
  | "other_account"
  | "not_whole"
  | "commit_missing"
  | "not_ancestor"
  | "base_moved";

/**
 * Which part of a change a review covers.
 *
 * - `full`: the whole change. With `fallback` it is a review of a merge request that was reviewed before and that is
 *   not incremental, for that reason; `lastReviewedSha` is the last reviewed commit, when one is known.
 * - `incremental`: the commits after `fromSha`, the last reviewed commit. When `fromSha` is the head commit, nothing
 *   came after it and nothing was reviewed.
 */
export type ReviewScope =
  | { readonly kind: "full"; readonly fallback?: FullFallbackReason; readonly lastReviewedSha?: string }
  | { readonly kind: "incremental"; readonly fromSha: string };

/**
 * The part of the change the reviewer of a run gets: its scope, the commit it starts from, and the diff from that
 * commit to the head commit without its mechanical files, with the files that are reviewed, as `files` with their
 * status and as `changedFiles` by path, and the files that are skipped. `fromSha` is the base of the change for a full review and the last reviewed commit for an incremental one.
 * Everything here is of that range: `skippedFiles` of an incremental review are the mechanical files the commits after
 * the last reviewed one changed, not those of the whole change. `commitMessages` are the messages of the commits after
 * `fromSha` of an incremental review, which the reviewer gets as data; a full review has none here, because its
 * reviewer gets the description of the change.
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
 * The result of the review workflow: the local review, and the merge request with the plan of its comments when the
 * review was of one. The action of a finding is then the one the comment plan gives it.
 *
 * `scope` says which part of the change was reviewed, and `changedFiles` and `skippedFiles` are the files of that
 * part: of the commits after the last reviewed one when the review was incremental.
 *
 * `unwritten` is there when the review wrote its comments to the merge request: one line for each comment that could
 * not be written, and no line when all were. `commentPlan` is then the plan as it was carried out, and the findings
 * carry the refs of their comments. It is there too, with one line that says why, when the review was to write and
 * wrote no comment at all: because the merge request got a new commit during the review, or because the judge could
 * not judge any finding. In the second case there is no plan.
 *
 * `skills` is there when the run listed a skill, left one out or could not list a source, and says what became of each. A review that had no
 * skill, and one that ended before the skills were listed, has no `skills`.
 */
export interface ReviewResult extends Omit<LocalReviewResult, "findings"> {
  readonly findings: readonly PlannedFinding[];
  readonly scope: ReviewScope;
  readonly mergeRequest?: ReviewedMergeRequest;
  readonly commentPlan?: CommentPlan;
  readonly unwritten?: readonly string[];
  readonly skills?: SkillReport;
}

/**
 * What became of the skills of a review. `uses` has every skill the models could read, in the order of the ids: its
 * id, its origin, the digest of its `SKILL.md` when it is known, whether a file of it was read, and the reason it was
 * closed when one of its files failed its check. `skipped` has every skill that was found and left out, with the
 * reason. `unlisted` has every source that could not list its skills, with the message of its failure: the review
 * went on without the skills of that source.
 */
export interface SkillReport {
  readonly uses: readonly SkillUse[];
  readonly skipped: readonly SkippedSkill[];
  readonly unlisted: readonly UnlistedSource[];
}

/**
 * What a review wrote to its merge request: the comment plan as it was carried out, and one line for each comment
 * that could not be written. A review that was to write and wrote no comment at all has one line that says why, and
 * no plan when it never had one.
 */
export interface CommentWrite {
  readonly plan: CommentPlan | undefined;
  readonly failures: readonly string[];
}

/**
 * What every result of a review says about its change, the empty result too: the two commits, the files that are
 * reviewed, and the changed files that are skipped as mechanical, each with its rule. `scope` is left out until the
 * review chose one: a basis without it is of the whole change, which an empty change that ends the review before that
 * choice is.
 */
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
 * The two commits a change is measured against. `targetSha` is the commit of the branch the change goes into, as it
 * was given: the commit of `--base`, or the base commit of the merge request. `baseSha` is where the change left that
 * branch, the commit the diff starts from.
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
