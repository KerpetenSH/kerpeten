import { type After, ExitCode, FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import { ReviewerContext } from "../../../harnesses/review/ReviewerContext.ts";
import { terminalLine } from "../../../text/text-utils.ts";
import type { ReviewResult } from "../../review/types/review-workflow.ts";
import { planStopMessage } from "../review-command-utils.ts";
import type { ReviewSetupStep } from "./ReviewSetupStep.ts";

/**
 * Looks at the result of the local review, which ran before it: logs its usage, ends with 1 when the ChatGPT plan
 * stopped the review or the reviewer gave no result, and reports on stderr a partial review, the count of changed
 * files that were not reviewed and each comment that could not be written to the merge request, one line each, after
 * which the command goes on to print the findings.
 *
 * A review that ends with 1 here prints nothing on stdout, so it reports each changed file that was not reviewed on
 * stderr, one line each with its part and the reason, before its error. A review split into parts whose sessions got
 * the list of changed files cut at the reviewer's input limit reports that too, when at least one session started: a
 * session then did not see the paths of the files of the other parts that are not listed.
 */
@FlowStep({
  name: "review-outcome",
  description:
    "Logs the usage of the local review and reports a stopped, failed or partial review, the changed files that were not reviewed and each comment that could not be written.",
})
export class ReviewOutcomeStep extends FlowStepBase {
  public execute(state: After<typeof ReviewSetupStep> & ReviewResult) {
    const { plan, log } = state;

    for (const entry of state.usage) log.info("usage", { ...entry });

    this.reportCutList(state);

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
   * Reports a review of more than one part whose sessions got the list of changed files cut at the input limit. A
   * review in which no session started gave no session a list, so it reports nothing of it.
   */
  private reportCutList(result: ReviewResult): void {
    if (result.parts.length < 2) return;

    if (result.parts.every((part) => part.status === "not_started")) return;

    const { omitted } = ReviewerContext.changedFilesBlock(result.changedFiles);

    if (omitted === 0) return;

    const total = result.changedFiles.length;

    this.command.report(
      `each reviewer session got ${total - omitted} of the ${total} changed files listed; a session did not see the paths of the other parts' files left out of the list`,
    );
  }
}
