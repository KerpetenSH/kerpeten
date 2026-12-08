import { FlowWorkflowBase, Workflow } from "@kerpetensh/harness-kit";
import { capabilitiesFlow } from "./capabilities-utils.ts";

@Workflow({
  name: "capabilities",
  description:
    "List the capabilities of this build, the parts that reach git, the file system and other processes, with what each one does and the permission it needs, then the permission groups a review can be given and the permissions each harness lists.",
  flow: capabilitiesFlow(),
  command: { name: "capabilities", usage: "", options: {} },
})
export class CapabilitiesCommand extends FlowWorkflowBase<ReturnType<typeof capabilitiesFlow>> {
  public override commandInput(): object {
    return {};
  }
}
