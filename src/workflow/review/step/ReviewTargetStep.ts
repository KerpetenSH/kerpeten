import { type After, FlowStep, FlowStepBase, Use } from "@kerpetensh/harness-kit";
import { Git } from "../../../capability/git/Git.ts";
import { HeadCommit } from "../../../capability/git/HeadCommit.ts";
import { platformWords } from "../../../capability/platform/platform-utils.ts";
import { ReviewInputError } from "../../../harnesses/review/ReviewInputError.ts";
import { errorMessage } from "../../../text/text-utils.ts";
import type { ChangeBase, ReviewedMergeRequest } from "../types/review-workflow.ts";
import type { MergeRequestStep } from "./MergeRequestStep.ts";

/**
 * Finds the two commits of the change: the commit of the branch it goes into and the commit it left that branch at,
 * their merge base with HEAD. For a merge request the first is its base commit, and HEAD must be its last commit,
 * which is checked first, so a working copy at another commit costs no model call. Without a merge request it is the
 * commit of `--base`, or of `origin/HEAD` without the flag. What it tells the user about the merge request is in the
 * words of its platform: a pull request and `gh` on GitHub, a merge request and `glab` on GitLab.
 */
@FlowStep({
  name: "review-target",
  description:
    "Finds the commit of the branch the change goes into, the base commit of the merge request or the commit of --base or origin/HEAD, and the merge base of that commit and HEAD; for a merge request it first requires HEAD to be its last commit.",
})
export class ReviewTargetStep extends FlowStepBase {
  @Use(Git)
  private readonly git!: Git;

  @Use(HeadCommit)
  private readonly head!: HeadCommit;

  public async execute(state: After<typeof MergeRequestStep>) {
    const { mergeRequest } = state;
    const head = this.head.sha;

    if (mergeRequest !== undefined && mergeRequest.headSha !== head) {
      throw new ReviewInputError(this.otherCommitMessage(mergeRequest, head));
    }

    const target =
      mergeRequest === undefined
        ? await this.branchBase(state.base, head)
        : await this.mergeRequestBase(mergeRequest, head);

    return { target };
  }

  private otherCommitMessage(mergeRequest: ReviewedMergeRequest, head: string): string {
    const { number } = mergeRequest;
    const words = platformWords(mergeRequest.kind);

    return `HEAD is at ${head} but ${words.noun} ${number} is at ${mergeRequest.headSha}; the review is of the ${words.noun}'s last commit, so run \`${words.checkoutCommand(number)}\`, or push your commits, and run again`;
  }

  private async branchBase(base: string | undefined, head: string): Promise<ChangeBase> {
    const baseRev = base ?? (await this.git.defaultRemoteBranch());

    if (baseRev === undefined) {
      throw new ReviewInputError("no --base given and origin/HEAD is not set; pass --base <branch or commit>");
    }

    try {
      const targetSha = await this.git.resolveCommit(baseRev);

      return { targetSha, baseSha: await this.git.mergeBase(targetSha, head) };
    } catch (error) {
      throw new ReviewInputError(`cannot use ${baseRev} as the base: ${errorMessage(error)}`);
    }
  }

  private async mergeRequestBase(mergeRequest: ReviewedMergeRequest, head: string): Promise<ChangeBase> {
    const { baseSha, number } = mergeRequest;
    const { noun } = platformWords(mergeRequest.kind);

    if (!(await this.git.hasCommit(baseSha))) {
      throw new ReviewInputError(
        `the base commit ${baseSha} of ${noun} ${number} is not in this repository; fetch the branch the ${noun} goes into with \`git fetch origin\`, and run again`,
      );
    }

    try {
      return { targetSha: baseSha, baseSha: await this.git.mergeBase(baseSha, head) };
    } catch (error) {
      throw new ReviewInputError(`cannot use the base commit of ${noun} ${number}: ${errorMessage(error)}`);
    }
  }
}
