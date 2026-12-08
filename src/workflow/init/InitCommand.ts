import { ExitCode, FlowWorkflowBase, Workflow } from "@kerpetensh/harness-kit";
import { errorMessage } from "../../text/text-utils.ts";
import { initFlow } from "./init-utils.ts";

/** Ends with 0 once `.kerpeten.yml` is written, also when the setup check finds something missing. */
@Workflow({
  name: "init",
  description:
    "Ask for the provider and model of the reviewer and of the judge and the language of the review comments, write .kerpeten.yml to the root of this git repository and check the setup. An existing .kerpeten.yml is never changed.",
  flow: initFlow(),
  command: { name: "init", usage: "", options: {} },
})
export class InitCommand extends FlowWorkflowBase<ReturnType<typeof initFlow>> {
  public override commandInput(): object {
    return {};
  }

  protected override rescue(error: unknown): number {
    return this.command.fail(ExitCode.FAILED, errorMessage(error));
  }
}
