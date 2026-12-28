import { Inject, Service } from "@asenajs/ioc";
import { ExitCode, type StepContext } from "@kerpetensh/harness-kit";
import { CiMergeRequest } from "../../../capability/ci/CiMergeRequest.ts";
import type { CiMergeRequestNumber } from "../../../capability/ci/types/ci.ts";
import { Telemetry } from "../../../capability/telemetry/Telemetry.ts";
import { Logger } from "../../../log/Logger.ts";
import { reviewMode } from "../review-command-utils.ts";
import type { ReviewFlags } from "../types/review-command.ts";

@Service()
export class ReviewFlagStep {
  @Inject(Logger)
  private readonly logger!: Logger;

  @Inject(CiMergeRequest)
  private readonly ciMergeRequests!: CiMergeRequest;

  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

  public execute(state: ReviewFlags, context: StepContext) {
    const log = this.logger.copiedTo(this.telemetry.log).child({ command: context.command.name });
    let ciMergeRequest: CiMergeRequestNumber | undefined;

    if (state.mrFlag === undefined && state.base === undefined) {
      const found = this.ciMergeRequests.read();

      if (!found.ok) {
        return context.end(
          context.command.fail(
            ExitCode.USAGE,
            `the number of the pull request or merge request of this CI pipeline cannot be read: ${found.error}; give --mr <n> to name it`,
          ),
        );
      }

      ciMergeRequest = found.mergeRequest;
    }

    const mr = state.mrFlag ?? ciMergeRequest?.number;

    this.telemetry.describe({ "kerpeten.review.mode": reviewMode(mr), "kerpeten.review.dry_run": state.dryRun });

    if (!state.dryRun && mr === undefined) {
      return context.end(
        context.command.fail(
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
