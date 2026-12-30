import { FlowWorkflowBase, Workflow } from "@kerpetensh/harness-kit";
import { selfCheckFlow } from "./self-check-utils.ts";

@Workflow({
  name: "self-check",
  description: "Check this build without the network.",
  flow: selfCheckFlow(),
  command: { name: "self-check", usage: "", options: {} },
})
export class SelfCheckCommand extends FlowWorkflowBase<ReturnType<typeof selfCheckFlow>> {
  public override commandInput(): object {
    return {};
  }
}
