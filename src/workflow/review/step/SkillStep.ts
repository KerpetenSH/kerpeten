import { type After, FlowStep, FlowStepBase, Use } from "@kerpetensh/harness-kit";
import { Git } from "../../../capability/git/Git.ts";
import { Skills } from "../../../capability/skills/Skills.ts";
import type { ReviewScopeStep } from "./ReviewScopeStep.ts";

/**
 * Opens the skills of the run before any model is called: the skills of the folders `skills.paths` of the
 * configuration, as the commit of the branch the change goes into has them, never as HEAD has them. So a skill the
 * change adds or edits is not in force until the change is merged.
 *
 * The log says how many skills were listed. A skill that was found and cannot be used is left out and logged as a
 * warning with its reason, and so is a source that could not list its skills; the review goes on without them. When
 * a configured folder is not the same at HEAD as at that commit, a warning says that the skills of the change are not
 * in force.
 */
@FlowStep({
  name: "skills",
  description:
    "Lists the skills of the configured folders as the commit of the branch the change goes into has them, before any model is called; logs each skill that is left out with its reason, and warns when the change itself holds other skill files, which are not in force.",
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

    for (const folder of paths) {
      const atTarget = await this.git.treeEntry(change.targetSha, folder);
      const atHead = await this.git.treeEntry(change.headSha, folder);

      if (atTarget?.kind !== atHead?.kind || atTarget?.id !== atHead?.id) {
        log.warn("skills of the change are not in force", { folder, base: change.targetSha });
      }
    }

    return {};
  }
}
