import { type After, ExitCode, Workflow, WorkflowBase } from "@kerpetensh/harness-kit";
import { errorMessage } from "../../text/text-utils.ts";
import { InitCheckStep } from "./step/InitCheckStep.ts";
import { InitQuestionStep } from "./step/InitQuestionStep.ts";
import { InitTargetStep } from "./step/InitTargetStep.ts";
import { InitWriteStep } from "./step/InitWriteStep.ts";

/** Ends with 0 once `.kerpeten.yml` is written, also when the setup check finds something missing. */
@Workflow({
  name: "init",
  description:
    "Ask for the provider and model of the reviewer and of the judge and the language of the review comments, write .kerpeten.yml to the root of this git repository and check the setup. An existing .kerpeten.yml is never changed.",
  steps: [InitTargetStep, InitQuestionStep, InitWriteStep, InitCheckStep],
  command: { name: "init", usage: "", options: {} },
})
export class InitCommand extends WorkflowBase<object, After<typeof InitCheckStep>, number> {
  public override commandInput(): object {
    return {};
  }

  protected override rescue(error: unknown): number {
    return this.command.fail(ExitCode.FAILED, errorMessage(error));
  }

  protected finish(): number {
    return ExitCode.OK;
  }
}
