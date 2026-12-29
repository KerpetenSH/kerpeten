import { type CommandArgs, ExitCode, FlowWorkflowBase, UsageError, Workflow } from "@kerpetensh/harness-kit";
import { PlatformChoiceError } from "../../capability/platform/PlatformChoiceError.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { collectCommandFlow } from "./collect-utils.ts";
import type { CollectInput } from "./types/collect.ts";

@Workflow({
  name: "collect",
  description: "Tell the backend how the reviewed pull requests or merge requests ended.",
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
