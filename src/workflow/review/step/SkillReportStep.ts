import { Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { Skills } from "../../../capability/skills/Skills.ts";
import type { SkillReport } from "../types/review-workflow.ts";

@Service()
export class SkillReportStep {
  @Use(Skills)
  private readonly opened!: Skills;

  public execute(_state: object) {
    const skills: SkillReport = {
      uses: this.opened.uses(),
      skipped: this.opened.skipped,
      unlisted: this.opened.unlisted,
    };

    return { skills };
  }
}
