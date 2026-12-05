import { type After, ExitCode, FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import { changedFilesBlock } from "../../../harnesses/review/review-utils.ts";
import { terminalLine } from "../../../text/text-utils.ts";
import type { ReviewResult } from "../../review/types/review-workflow.ts";
import { planStopMessage } from "../review-command-utils.ts";
import type { ReviewConfigStep } from "./ReviewConfigStep.ts";

@FlowStep({
  name: "review-outcome",
  description:
    "Logs the usage of the local review and reports a stopped, failed or partial review, the changed files that were not reviewed and each comment that could not be written.",
})
export class ReviewOutcomeStep extends FlowStepBase {
  public execute(state: After<typeof ReviewConfigStep> & ReviewResult) {
    const { plan, log } = state;

    for (const entry of state.usage) log.info("usage", { ...entry });

    if (state.config.limits.max_reviewer_parallel > 1) this.reportCutList(state);

    const fatal =
      plan?.adapter.failure !== undefined
        ? planStopMessage(plan.adapter.failure)
        : state.failure !== undefined
          ? `the reviewer gave no result (${state.reviewerPartialReason ?? "model_error"}): ${terminalLine(state.failure)}`
          : undefined;

    if (fatal !== undefined) {
      for (const file of state.notReviewed) {
        this.command.report(
          `changed file not reviewed: ${terminalLine(file.path)} (part ${file.part}: ${file.reason})`,
        );
      }

      return this.end(this.command.fail(ExitCode.FAILED, fatal));
    }

    if (state.reviewerPartialReason !== undefined)
      this.command.report(`partial review (${state.reviewerPartialReason})`);

    if (state.judgePartialReason !== undefined)
      this.command.report(`partial judge stage (${state.judgePartialReason})`);

    if (state.notReviewed.length > 0)
      this.command.report(
        `${state.notReviewed.length} changed ${state.notReviewed.length === 1 ? "file was" : "files were"} not reviewed; the output lists them`,
      );

    for (const failure of state.unwritten ?? []) this.command.report(failure);

    return {};
  }

  /**
   * Only a review with a session for each part has this to say: one session for every part gets the diff of each,
   * so it sees every path whatever the list leaves out.
   */
  private reportCutList(result: ReviewResult): void {
    if (result.parts.length < 2) return;

    if (result.parts.every((part) => part.status === "not_started")) return;

    const { omitted } = changedFilesBlock(result.changedFiles);

    if (omitted === 0) return;

    const total = result.changedFiles.length;

    this.command.report(
      `each reviewer session got ${total - omitted} of the ${total} changed files listed; a session did not see the paths of the other parts' files left out of the list`,
    );
  }
}
