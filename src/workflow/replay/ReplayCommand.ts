import { type CommandArgs, ExitCode, FlowWorkflowBase, UsageError, Workflow } from "@kerpetensh/harness-kit";
import { PlatformChoiceError } from "../../capability/platform/PlatformChoiceError.ts";
import { ReviewInputError } from "../../harnesses/review/ReviewInputError.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { replayCommandFlow } from "./replay-utils.ts";
import type { ReplayInput } from "./types/replay.ts";

@Workflow({
  name: "replay",
  description:
    "Write the comments of an earlier review to a pull request or merge request again, from the run record the backend holds. No model is called. Use it when a project moved to another platform, or when the comments of a review were lost. HEAD must be the last commit of the merge request, and it must contain the commit the run reviewed. A finding that already has a comment there is not written again. The replay is sent to the backend as a run of its own, so collect works for its comments. With --dry-run it writes nothing and shows the comments it would write.",
  flow: replayCommandFlow(),
  command: {
    name: "replay",
    usage: "--run <id> --mr <n> [--dry-run]",
    options: { run: { type: "string" }, mr: { type: "string" }, "dry-run": { type: "boolean" } },
  },
})
export class ReplayCommand extends FlowWorkflowBase<ReturnType<typeof replayCommandFlow>> {
  private static readonly RUN_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

  private static readonly MR_NUMBER = /^[1-9][0-9]{0,8}$/;

  public override commandInput(args: CommandArgs): ReplayInput {
    const run = args.string("run") ?? "";
    const mr = args.string("mr") ?? "";

    if (!ReplayCommand.RUN_ID.test(run)) throw new UsageError("--run needs the id of a run, as its record has it");

    if (!ReplayCommand.MR_NUMBER.test(mr)) {
      throw new UsageError("--mr must be the number of a pull request or merge request, 1 or more");
    }

    return { run, mr: Number(mr), dryRun: args.boolean("dry-run") };
  }

  protected override rescue(error: unknown): number {
    const wrongInput = error instanceof PlatformChoiceError || error instanceof ReviewInputError;

    return this.command.fail(wrongInput ? ExitCode.USAGE : ExitCode.FAILED, errorMessage(error));
  }
}
