import { Inject, Service } from "@asenajs/ioc";
import { type After, ExitCode, type StepContext } from "@kerpetensh/harness-kit";
import { Telemetry } from "../../../capability/telemetry/Telemetry.ts";
import { changedFilesBlock } from "../../../harnesses/review/review-utils.ts";
import { terminalLine } from "../../../text/text-utils.ts";
import type { ReviewResult } from "../../review/types/review-workflow.ts";
import { planStopMessage, resultAttributes } from "../review-command-utils.ts";
import type { ReviewConfigStep } from "./ReviewConfigStep.ts";

@Service()
export class ReviewOutcomeStep {
  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

  public execute(state: After<typeof ReviewConfigStep> & ReviewResult, context: StepContext) {
    const { plan, log } = state;

    this.telemetry.describe(resultAttributes(state));
    this.telemetry.findings(state.findings);

    for (const entry of state.usage) log.info("usage", { ...entry });

    if (state.config.limits.max_reviewer_parallel > 1) this.reportCutList(state, context);

    const fatal =
      plan?.adapter.failure !== undefined
        ? planStopMessage(plan.adapter.failure)
        : state.failure !== undefined
          ? `the reviewer gave no result (${state.reviewerPartialReason ?? "model_error"}): ${terminalLine(state.failure)}`
          : undefined;

    if (fatal !== undefined) {
      for (const file of state.notReviewed) {
        context.command.report(
          `changed file not reviewed: ${terminalLine(file.path)} (part ${file.part}: ${file.reason})`,
        );
      }

      return context.end(context.command.fail(ExitCode.FAILED, fatal));
    }

    if (state.reviewerPartialReason !== undefined)
      context.command.report(`partial review (${state.reviewerPartialReason})`);

    if (state.judgePartialReason !== undefined)
      context.command.report(`partial judge stage (${state.judgePartialReason})`);

    if (state.notReviewed.length > 0)
      context.command.report(
        `${state.notReviewed.length} changed ${state.notReviewed.length === 1 ? "file was" : "files were"} not reviewed; the output lists them`,
      );

    for (const { name, status, reviewerReason, judgeReason, error } of state.extraReviews ?? []) {
      if (status === "completed") continue;

      const reasons = [
        ...(reviewerReason === undefined ? [] : [reviewerReason]),
        ...(judgeReason === undefined ? [] : [`judge: ${judgeReason}`]),
      ];

      const detail = error === undefined ? "" : `: ${terminalLine(error)}`;

      context.command.report(`${status} extra review ${name} (${reasons.join(", ")})${detail}`);
    }

    for (const failure of state.unwritten ?? []) context.command.report(failure);

    return {};
  }

  /**
   * Only a review with a session for each part has this to say: one session for every part gets the diff of each,
   * so it sees every path whatever the list leaves out.
   */
  private reportCutList(result: ReviewResult, context: StepContext): void {
    if (result.parts.length < 2) return;

    if (result.parts.every((part) => part.status === "not_started")) return;

    const { omitted } = changedFilesBlock(result.changedFiles);

    if (omitted === 0) return;

    const total = result.changedFiles.length;

    context.command.report(
      `each reviewer session got ${total - omitted} of the ${total} changed files listed; a session did not see the paths of the other parts' files left out of the list`,
    );
  }
}
