import { type CommandArgs, ExitCode, FlowWorkflowBase, UsageError, Workflow } from "@kerpetensh/harness-kit";
import { PlatformChoiceError } from "../../capability/platform/PlatformChoiceError.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { collectCommandFlow } from "./collect-utils.ts";
import type { CollectInput } from "./types/collect.ts";

@Workflow({
  name: "collect",
  description:
    "Send what became of Kerpeten's findings to the backend, for the pull requests or merge requests of the project the origin remote names that were merged or closed: which code changed, which findings the team turned down with a 👎 and why. The findings turned down on a merged one are not written again on the next. --pending takes every one that was reviewed since its last record, so run it on a schedule; --mr <n> takes one. An open one is skipped. One that cannot be read whole is not sent and is tried again the next time; the command then ends with 1.",
  flow: collectCommandFlow(),
  command: {
    name: "collect",
    usage: "--pending | --mr <n>",
    options: { pending: { type: "boolean" }, mr: { type: "string" } },
  },
})
export class CollectCommand extends FlowWorkflowBase<ReturnType<typeof collectCommandFlow>> {
  private static readonly MR_NUMBER = /^[1-9][0-9]{0,8}$/;

  public override commandInput(args: CommandArgs): CollectInput {
    const mr = args.string("mr");

    if (args.boolean("pending") === (mr !== undefined)) throw new UsageError("give either --pending or --mr <n>");
    if (mr === undefined) return {};

    if (!CollectCommand.MR_NUMBER.test(mr)) {
      throw new UsageError("--mr must be the number of a pull request or merge request, 1 or more");
    }

    return { mr: Number(mr) };
  }

  protected override rescue(error: unknown): number {
    return this.command.fail(
      error instanceof PlatformChoiceError ? ExitCode.USAGE : ExitCode.FAILED,
      errorMessage(error),
    );
  }
}
