import { Inject } from "@asenajs/ioc";
import { ExitCode, FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import { CiMergeRequest } from "../../../capability/ci/CiMergeRequest.ts";
import type { CiMergeRequestNumber } from "../../../capability/ci/types/ci.ts";
import { Logger } from "../../../log/Logger.ts";
import type { ReviewFlags } from "../types/review-command.ts";

/**
 * Opens the command's log and decides which merge request the review is of: the one of `--mr`, or, without `--mr`
 * and `--base`, the one of the CI pipeline the environment names, which the log says. An environment of a pipeline
 * for a merge request whose number cannot be read ends the command with 2 and the variable that failed. A review that
 * is no dry run and has no merge request is refused with 2 and a message that says what to do, because it has nowhere
 * to write its comments. `--full` is taken as it is: it asks a review of a merge request for the whole change, and
 * changes nothing for a review without one, which always covers the whole change.
 */
@FlowStep({
  name: "review-flags",
  description:
    "Opens the log of the review command, takes the merge request number from --mr or from the CI environment, and refuses a review that would write but names no merge request.",
})
export class ReviewFlagStep extends FlowStepBase {
  @Inject(Logger)
  private readonly logger!: Logger;

  @Inject(CiMergeRequest)
  private readonly ciMergeRequests!: CiMergeRequest;

  public execute(state: ReviewFlags) {
    const log = this.logger.child({ command: this.command.name });
    let ciMergeRequest: CiMergeRequestNumber | undefined;

    if (state.mrFlag === undefined && state.base === undefined) {
      const found = this.ciMergeRequests.read();

      if (!found.ok) {
        return this.end(
          this.command.fail(
            ExitCode.USAGE,
            `the number of the pull request or merge request of this CI pipeline cannot be read: ${found.error}; give --mr <n> to name it`,
          ),
        );
      }

      ciMergeRequest = found.mergeRequest;
    }

    const mr = state.mrFlag ?? ciMergeRequest?.number;

    if (!state.dryRun && mr === undefined) {
      return this.end(
        this.command.fail(
          ExitCode.USAGE,
          "a review without --dry-run writes its comments to a pull request, and this one names none, so it has nowhere to write: give --mr <n> to review pull request n and write to it, or --dry-run to only print the findings",
        ),
      );
    }

    if (ciMergeRequest !== undefined) {
      log.info("merge request number from CI", { mr: ciMergeRequest.number, source: ciMergeRequest.variable });
    }

    return { log, mr, ciMergeRequest };
  }
}
