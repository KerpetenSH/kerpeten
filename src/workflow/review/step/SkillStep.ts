import { type After, FlowStep, FlowStepBase, Use } from "@kerpetensh/harness-kit";
import { Git } from "../../../capability/git/Git.ts";
import { GitError } from "../../../capability/git/GitError.ts";
import { GitTimeoutError } from "../../../capability/git/GitTimeoutError.ts";
import { Skills } from "../../../capability/skills/Skills.ts";
import type { ReviewScopeStep } from "./ReviewScopeStep.ts";

/**
 * Lists the skills as the commit of the branch the change goes into has them, never as HEAD has them, so a skill the
 * change adds or edits is not in force until it is merged.
 */
@FlowStep({
  name: "skills",
  description:
    "Lists the skills of the configured folders as the commit of the branch the change goes into has them, before any model is called, and makes the list the reviewer and the judge get; logs each skill that is left out with its reason and warns when the change itself holds other skill files, which are not in force; a git error in that comparison is logged and the review goes on.",
})
export class SkillStep extends FlowStepBase {
  @Use(Skills)
  private readonly skills!: Skills;

  @Use(Git)
  private readonly git!: Git;

  public async execute(state: After<typeof ReviewScopeStep>) {
    const { change, config, log } = state;
    const { skills } = this;
    const { paths } = config.skills;

    await skills.open(change.targetSha, paths);

    log.info("skills listed", { skills: skills.entries.length, base: change.targetSha });

    for (const skipped of skills.skipped) {
      log.warn("skill not listed", { origin: skipped.origin, skill: skipped.path, reason: skipped.reason });
    }

    for (const source of skills.unlisted) {
      log.warn("skill source not listed", { origin: source.origin, reason: source.reason });
    }

    try {
      for (const folder of paths) {
        if (await this.differs(change.targetSha, change.headSha, folder)) {
          log.warn("skills of the change are not in force", { folder, base: change.targetSha });
        }
      }
    } catch (error) {
      if (!(error instanceof GitError || error instanceof GitTimeoutError)) throw error;

      log.warn("skill folders not compared", { base: change.targetSha, reason: error.message });
    }

    return { skillList: skills.catalog() };
  }

  private async differs(target: string, head: string, path: string): Promise<boolean> {
    const atTarget = await this.git.treeEntry(target, path);
    const atHead = await this.git.treeEntry(head, path);

    return atTarget?.kind !== atHead?.kind || atTarget?.id !== atHead?.id;
  }
}
