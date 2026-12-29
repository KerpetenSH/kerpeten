import { type CommandArgs, FlowWorkflowBase, UsageError, Workflow } from "@kerpetensh/harness-kit";
import { sendRunFlow } from "./send-run-utils.ts";
import type { SendRunInput } from "./types/send-run.ts";

@Workflow({
  name: "send-run",
  description:
    "Send the record of an earlier review to the backend, from the file the review kept in runs/ under the config directory. Use it when the backend could not be reached during the review. A record the backend already has is not stored twice, and the file is never changed.",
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
