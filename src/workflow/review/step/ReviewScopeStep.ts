import { Inject } from "@asenajs/ioc";
import { type After, FlowStep, FlowStepBase, Use } from "@kerpetensh/harness-kit";
import { Git } from "../../../capability/git/Git.ts";
import { GitDiff } from "../../../capability/git/GitDiff.ts";
import { GitError } from "../../../capability/git/GitError.ts";
import { GitTimeoutError } from "../../../capability/git/GitTimeoutError.ts";
import { changedPaths } from "../../../capability/git/git-utils.ts";
import { PlatformChoice } from "../../../capability/platform/PlatformChoice.ts";
import { PlatformError } from "../../../capability/platform/PlatformError.ts";
import { ChangeFilter } from "../../../layer/change/ChangeFilter.ts";
import type { WrittenSummary } from "../../../layer/comment/types/comment.ts";
import type { Logger } from "../../../log/Logger.ts";
import { errorMessage } from "../../../text/text-utils.ts";
import { emptyReport, reportBasis, summaryComments } from "../review-utils.ts";
import type {
  FullFallbackReason,
  ReviewChange,
  ReviewedChange,
  ReviewedMergeRequest,
  ReviewScope,
} from "../types/review-workflow.ts";
import type { WrittenCommentStep } from "./WrittenCommentStep.ts";

/**
 * Only a summary comment the account of the run wrote gives the last reviewed commit, so a comment by anybody else can
 * never make a review skip commits.
 */
@FlowStep({
  name: "review-scope",
  description:
    "Chooses what the review covers: the whole change, or for a merge request that was reviewed before only the commits after the last reviewed one, which the summary comment of the run's own account names; when that commit cannot be used the review covers the whole change and says why, and when nothing came after it the review ends before any model call.",
})
export class ReviewScopeStep extends FlowStepBase {
  @Inject(ChangeFilter)
  private readonly filter!: ChangeFilter;

  @Use(Git)
  private readonly git!: Git;

  @Use(GitDiff)
  private readonly diff!: GitDiff;

  @Use(PlatformChoice)
  private readonly platforms!: PlatformChoice;

  private whole(change: ReviewChange, scope: ReviewScope): ReviewedChange {
    return {
      scope,
      fromSha: change.baseSha,
      patch: change.patch,
      files: change.files,
      changedFiles: change.changedFiles,
      skippedFiles: change.skippedFiles,
      commitMessages: "",
    };
  }

  private fallback(reason: FullFallbackReason, lastReviewedSha?: string): ReviewScope {
    return { kind: "full", fallback: reason, ...(lastReviewedSha === undefined ? {} : { lastReviewedSha }) };
  }

  public async execute(state: After<typeof WrittenCommentStep>) {
    const { change, mergeRequest, written, config, log } = state;
    const head = change.headSha;

    if (mergeRequest === undefined || written === undefined) {
      return { reviewed: this.whole(change, { kind: "full" }) };
    }

    const summaries = summaryComments(written);

    const scope: ReviewScope =
      state.full === true || summaries.length === 0
        ? { kind: "full" }
        : await this.sinceLastReview(change, mergeRequest, summaries, log);

    if (scope.kind === "full") {
      if (scope.fallback === undefined) {
        log.info("review scope", { scope: scope.kind, why: state.full === true ? "--full" : "first review" });
      } else {
        log.warn("review scope: the whole change, not only the new commits", {
          scope: scope.kind,
          fallback: scope.fallback,
          last_reviewed: scope.lastReviewedSha,
        });
      }

      return { reviewed: this.whole(change, scope) };
    }

    const from = scope.fromSha;

    if (from === head) {
      log.info("nothing new since the last reviewed commit", { head });

      const nothing: ReviewedChange = {
        scope,
        fromSha: from,
        patch: "",
        files: [],
        changedFiles: [],
        skippedFiles: [],
        commitMessages: "",
      };

      return this.end(emptyReport(reportBasis(change, nothing)));
    }

    const changes = this.filter.apply(await this.diff.between(from, head), config);

    const reviewed: ReviewedChange = {
      scope,
      fromSha: from,
      patch: changes.patch,
      files: changes.files,
      changedFiles: changedPaths(changes.files),
      skippedFiles: changes.skipped,
      commitMessages: await this.git.commitMessages(from, head),
    };

    log.info("review scope", {
      scope: scope.kind,
      from,
      files: reviewed.changedFiles.length,
      skipped_files: reviewed.skippedFiles.length,
    });

    if (reviewed.patch.trim() === "") {
      log.info("nothing to review", { from, head, skipped_files: reviewed.skippedFiles.length });

      return this.end(emptyReport(reportBasis(change, reviewed)));
    }

    return { reviewed };
  }

  private async sinceLastReview(
    change: ReviewChange,
    mergeRequest: ReviewedMergeRequest,
    summaries: readonly WrittenSummary[],
    log: Logger,
  ): Promise<ReviewScope> {
    const account = await this.account(log);

    if (account === undefined) return this.fallback("account_unknown");

    const name = account.toLowerCase();
    const own = summaries.find((summary) => summary.author?.toLowerCase() === name);

    if (own === undefined) return this.fallback("other_account");

    const last = own.mark.headSha;
    const head = change.headSha;

    if (last === head) return { kind: "incremental", fromSha: last };

    if (last === change.baseSha) return this.fallback("not_whole", last);

    if (!(await this.git.hasCommit(last))) return this.fallback("commit_missing", last);

    if (!(await this.git.isAncestor(last, head))) return this.fallback("not_ancestor", last);

    if ((await this.baseOf(mergeRequest.baseSha, last, log)) !== change.baseSha) {
      return this.fallback("base_moved", last);
    }

    return { kind: "incremental", fromSha: last };
  }

  /** The account the review runs as, or `undefined` when the read failed. */
  private async account(log: Logger): Promise<string | undefined> {
    try {
      return await this.platforms.account();
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;

      log.warn("the account of the review could not be read", { error: error.message });

      return undefined;
    }
  }

  /** `undefined` when git names no merge base; a git that failed or did not finish is thrown as it is. */
  private async baseOf(mergeRequestBase: string, last: string, log: Logger): Promise<string | undefined> {
    try {
      return await this.git.mergeBase(mergeRequestBase, last);
    } catch (error) {
      if (error instanceof GitError || error instanceof GitTimeoutError) throw error;

      log.warn("no merge base of the base and the last reviewed commit", { error: errorMessage(error) });

      return undefined;
    }
  }
}
