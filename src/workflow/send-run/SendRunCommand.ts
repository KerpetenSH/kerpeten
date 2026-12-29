import { type CommandArgs, FlowWorkflowBase, UsageError, Workflow } from "@kerpetensh/harness-kit";
import { sendRunFlow } from "./send-run-utils.ts";
import type { SendRunInput } from "./types/send-run.ts";

@Workflow({
  name: "send-run",
  description: "Send the kept record of a review that could not reach the backend.",
  flow: sendRunFlow(),
  command: { name: "send-run", usage: "--file <path>", options: { file: { type: "string" } } },
})
export class SendRunCommand extends FlowWorkflowBase<ReturnType<typeof sendRunFlow>> {
  public override commandInput(args: CommandArgs): SendRunInput {
    const file = args.string("file") ?? "";

    if (file === "" || file.includes("\0")) throw new UsageError("--file needs the path of a run record");

    return { file };
  }
}
