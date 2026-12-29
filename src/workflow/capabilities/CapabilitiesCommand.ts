import { FlowWorkflowBase, Workflow } from "@kerpetensh/harness-kit";
import { capabilitiesFlow } from "./capabilities-utils.ts";

@Workflow({
  name: "capabilities",
  description: "List what this build can reach and the permissions for it.",
  flow: capabilitiesFlow(),
  command: { name: "capabilities", usage: "", options: {} },
})
export class CapabilitiesCommand extends FlowWorkflowBase<ReturnType<typeof capabilitiesFlow>> {
  public override commandInput(): object {
    return {};
  }
}
