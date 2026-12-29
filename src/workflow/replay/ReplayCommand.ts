import { type CommandArgs, ExitCode, FlowWorkflowBase, UsageError, Workflow } from "@kerpetensh/harness-kit";
import { PlatformChoiceError } from "../../capability/platform/PlatformChoiceError.ts";
import { ReviewInputError } from "../../harnesses/review/ReviewInputError.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { replayCommandFlow } from "./replay-utils.ts";
import type { ReplayInput } from "./types/replay.ts";

@Workflow({
  name: "replay",
  description: "Write the comments of an earlier review again from the backend, without a model.",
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
