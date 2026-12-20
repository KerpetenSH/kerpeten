import { Inject, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { CiMergeRequest } from "../../../capability/ci/CiMergeRequest.ts";
import { Git } from "../../../capability/git/Git.ts";
import { HeadCommit } from "../../../capability/git/HeadCommit.ts";
import { platformWords } from "../../../capability/platform/platform-utils.ts";
import { ReviewInputError } from "../../../harnesses/review/ReviewInputError.ts";
import { errorMessage } from "../../../text/text-utils.ts";
import type { ChangeBase, ReviewedMergeRequest, ReviewTargetStepNeeds } from "../types/review-workflow.ts";

@Service()
export class ReviewTargetStep {
  @Inject(CiMergeRequest)
  private readonly ci!: CiMergeRequest;

  @Use(Git)
  private readonly git!: Git;

  @Use(HeadCommit)
  private readonly head!: HeadCommit;

  public async execute(state: ReviewTargetStepNeeds) {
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
    const { kind, number } = mergeRequest;
    const words = platformWords(kind);
    const prefix = `HEAD is at ${head} but ${words.noun} ${number} is at ${mergeRequest.headSha}; the review is of the ${words.noun}'s last commit`;

    if (this.ci.runningIn(kind)) {
      return kind === "github"
        ? `${prefix}, so in GitHub Actions check out \`ref: \${{ github.event.pull_request.head.sha }}\` for pull request events (or \`ref: ${mergeRequest.headSha}\` otherwise) with \`fetch-depth: 0\``
        : `${prefix}, and this GitLab CI pipeline checked out another commit (for example a merged results pipeline); check out ${mergeRequest.headSha}, or in a merged results pipeline run \`kerpeten review --dry-run --base "$CI_MERGE_REQUEST_TARGET_BRANCH_SHA"\` without \`--mr\``;
    }

    return `${prefix}, so run \`${words.checkoutCommand(number)}\`, or push your commits, and run again`;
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
