import { Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { Git } from "../../../capability/git/Git.ts";
import { platformWords } from "../../../capability/platform/platform-utils.ts";
import { ReviewInputError } from "../../../harnesses/review/ReviewInputError.ts";
import type { ReplayRunInput } from "../types/replay.ts";

/** Refuses a merge request that does not contain the commit the run reviewed. */
@Service()
export class ReplayTargetStep {
  @Use(Git)
  private readonly git!: Git;

  public async execute({ record, target }: ReplayRunInput) {
    const { mergeRequest } = target;

    if (mergeRequest === undefined) throw new Error("a replay needs a merge request");

    const { head_sha: reviewed, run_id: run } = record;
    const { headSha, number, kind } = mergeRequest;

    if (!(await this.git.hasCommit(reviewed)) || !(await this.git.isAncestor(reviewed, headSha))) {
      const { noun } = platformWords(kind);

      throw new ReviewInputError(
        `${noun} ${number} does not contain the commit ${reviewed} that the run ${run} reviewed, so nothing was written; give the ${noun} of the same commits, or review it with \`kerpeten review --mr ${number}\``,
      );
    }

    return { mergeRequest };
  }
}
