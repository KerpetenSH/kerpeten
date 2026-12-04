import { type After, FlowStep, FlowStepBase, Use } from "@kerpetensh/harness-kit";
import { Skills } from "../../../capability/skills/Skills.ts";
import type { SkillReport } from "../types/review-workflow.ts";
import type { CommentWriteStep } from "./CommentWriteStep.ts";

/** It is the last flow step, so the reviewer and the judge have ended and every read of a skill is counted. */
@FlowStep({
  name: "skill-report",
  description:
    "Reads what became of each skill of the run for the result, after the reviewer and the judge ended: whether it was read, why it was closed, which skills were left out and which source could not list.",
})
export class SkillReportStep extends FlowStepBase {
  @Use(Skills)
  private readonly opened!: Skills;

  public execute(_state: After<typeof CommentWriteStep>) {
    const skills: SkillReport = {
      uses: this.opened.uses(),
      skipped: this.opened.skipped,
      unlisted: this.opened.unlisted,
    };

    return { skills };
  }
}
