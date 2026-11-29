import { Inject } from "@asenajs/ioc";
import { type After, FlowStep, FlowStepBase, Use } from "@kerpetensh/harness-kit";
import { Git } from "../../../capability/git/Git.ts";
import { GitDiff } from "../../../capability/git/GitDiff.ts";
import { GitError } from "../../../capability/git/GitError.ts";
import { GitTimeoutError } from "../../../capability/git/GitTimeoutError.ts";
import { PlatformChoice } from "../../../capability/platform/PlatformChoice.ts";
import { PlatformError } from "../../../capability/platform/PlatformError.ts";
import { ChangeFilter } from "../../../layer/change/ChangeFilter.ts";
import type { WrittenSummary } from "../../../layer/comment/types/comment.ts";
import type { Logger } from "../../../log/Logger.ts";
import { errorMessage } from "../../../text/text-utils.ts";
import { ReviewReport } from "../ReviewReport.ts";
import { summaryComments } from "../review-utils.ts";
import type {
  FullFallbackReason,
  ReviewChange,
  ReviewedChange,
  ReviewedMergeRequest,
  ReviewScope,
} from "../types/review-workflow.ts";
import type { WrittenCommentStep } from "./WrittenCommentStep.ts";

/**
 * Chooses which part of the change the run reviews. The first review of a merge request covers its whole change. A
 * later one covers only the commits after the last reviewed commit, and `--full` asks for the whole change again. A
 * review of no merge request always covers the whole change.
 *
 * The last reviewed commit is the one the hidden marker of the summary comment names. It is kept nowhere else, so a
 * merge request whose summary comment was deleted is reviewed as a whole. Only a summary comment the account of the
 * run wrote counts: anybody can write a comment that ends with a marker, and such a comment must never make a review
 * skip commits. So the account is read from the platform, and the first summary comment in read order whose author it
 * is, compared without regard to case, gives the commit. The account is read only when a summary comment is there,
 * after the checks of the working copy and before any model is called. The platform says what the account is: inside
 * GitHub Actions the token of the workflow cannot read its account, and the GitHub platform names it
 * `github-actions[bot]` there, so such a job gets incremental reviews too.
 *
 * The rules, in this order:
 *
 * 1. No merge request, or `--full`: the whole change.
 * 2. No summary comment of Kerpeten: the whole change, because it is the first review.
 * 3. The account cannot be read, or the platform gives none: the whole change, with `account_unknown`.
 * 4. No summary comment of that account: the whole change, with `other_account`.
 * 5. The last reviewed commit is the head commit: nothing is new, and the review ends here with an empty result. No
 *    model is called and nothing is written, so the summary comment stays as it is.
 * 6. It is the base of the change: the last run was not whole, so the whole change, with `not_whole`.
 * 7. It is not in the local repository: the whole change, with `commit_missing`. Nothing is fetched.
 * 8. It is no ancestor of the head commit: the whole change, with `not_ancestor`.
 * 9. The merge base of the merge request's base and that commit is not the base of the change: the base branch was
 *    merged into the branch since, so the whole change, with `base_moved`.
 * 10. Otherwise the commits after it: the diff from that commit to the head commit, without its mechanical files, as
 *     the change filter leaves it. A diff with no file left to review ends the review with an empty result, before any
 *     model call.
 *
 * What the flow step adds is of the reviewed range. A review of the whole change keeps the files and the skipped files
 * of the change. An incremental review has the files the commits after the last reviewed one changed, and the skipped
 * files among them: a mechanical file that only an earlier commit changed is not named again. A review with nothing
 * new has neither. The judge and the lines a comment can sit on still take the diff of the whole change.
 *
 * A fallback to the whole change is never silent: its reason is in the scope of the result, which the command prints,
 * and in the log.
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

  private static whole(change: ReviewChange, scope: ReviewScope): ReviewedChange {
    return {
      scope,
      fromSha: change.baseSha,
      patch: change.patch,
      changedFiles: change.changedFiles,
      skippedFiles: change.skippedFiles,
      commitMessages: "",
    };
  }

  private static fallback(reason: FullFallbackReason, lastReviewedSha?: string): ReviewScope {
    return { kind: "full", fallback: reason, ...(lastReviewedSha === undefined ? {} : { lastReviewedSha }) };
  }

  public async execute(state: After<typeof WrittenCommentStep>) {
    const { change, mergeRequest, written, config, log } = state;
    const head = change.headSha;

    if (mergeRequest === undefined || written === undefined) {
      return { reviewed: ReviewScopeStep.whole(change, { kind: "full" }) };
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

      return { reviewed: ReviewScopeStep.whole(change, scope) };
    }

    const from = scope.fromSha;

    if (from === head) {
      log.info("nothing new since the last reviewed commit", { head });

      const nothing: ReviewedChange = {
        scope,
        fromSha: from,
        patch: "",
        changedFiles: [],
        skippedFiles: [],
        commitMessages: "",
      };

      return this.end(ReviewReport.empty(ReviewReport.basis(change, nothing)));
    }

    const changes = this.filter.apply(await this.diff.between(from, head), config);

    const reviewed: ReviewedChange = {
      scope,
      fromSha: from,
      patch: changes.patch,
      changedFiles: GitDiff.changedPaths(changes.files),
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

      return this.end(ReviewReport.empty(ReviewReport.basis(change, reviewed)));
    }

    return { reviewed };
  }

  /**
   * The scope of a review of a merge request that has the summary comments `summaries`: the commits after the last
   * reviewed commit, or the whole change with the reason why not. The last reviewed commit is the head commit when
   * nothing is new.
   */
  private async sinceLastReview(
    change: ReviewChange,
    mergeRequest: ReviewedMergeRequest,
    summaries: readonly WrittenSummary[],
    log: Logger,
  ): Promise<ReviewScope> {
    const account = await this.account(log);

    if (account === undefined) return ReviewScopeStep.fallback("account_unknown");

    const name = account.toLowerCase();
    const own = summaries.find((summary) => summary.author?.toLowerCase() === name);

    if (own === undefined) return ReviewScopeStep.fallback("other_account");

    const last = own.mark.headSha;
    const head = change.headSha;

    if (last === head) return { kind: "incremental", fromSha: last };

    if (last === change.baseSha) return ReviewScopeStep.fallback("not_whole", last);

    if (!(await this.git.hasCommit(last))) return ReviewScopeStep.fallback("commit_missing", last);

    if (!(await this.git.isAncestor(last, head))) return ReviewScopeStep.fallback("not_ancestor", last);

    if ((await this.baseOf(mergeRequest.baseSha, last, log)) !== change.baseSha) {
      return ReviewScopeStep.fallback("base_moved", last);
    }

    return { kind: "incremental", fromSha: last };
  }

  /**
   * The account the review runs as, or `undefined` when the platform gives none or the read failed. A failed read is
   * logged with what the platform said.
   */
  private async account(log: Logger): Promise<string | undefined> {
    try {
      const account = await this.platforms.account();

      if (account === undefined) log.warn("the account of the review is not read on this platform");

      return account;
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;

      log.warn("the account of the review could not be read", { error: error.message });

      return undefined;
    }
  }

  /**
   * The merge base of the merge request's base commit and the last reviewed commit, or `undefined` when git names
   * none, which is a base that moved as well. A git that failed or did not finish is thrown as it is.
   */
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
