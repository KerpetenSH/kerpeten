import { type After, FlowStep, FlowStepBase, Use } from "@kerpetensh/harness-kit";
import { ConfigLoader } from "../../../capability/config/ConfigLoader.ts";
import { Git } from "../../../capability/git/Git.ts";
import { GitError } from "../../../capability/git/GitError.ts";
import { GitTimeoutError } from "../../../capability/git/GitTimeoutError.ts";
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
 * in force. That comparison only warns: when git cannot compare the folders, a warning says so and the review goes on
 * with the skills already listed.
 *
 * The folders themselves come from the configuration of the checkout, as every other setting does. When the change
 * holds another `.kerpeten.yml` than that commit, a warning says so: a change can name other folders, or none.
 */
@FlowStep({
  name: "skills",
  description:
    "Lists the skills of the configured folders as the commit of the branch the change goes into has them, before any model is called; logs each skill that is left out with its reason, warns when the change itself holds other skill files, which are not in force, and warns when the change holds another configuration file, since the skill folders are read from it; a git error in that comparison is logged and the review goes on.",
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
      if (await this.differs(change.targetSha, change.headSha, ConfigLoader.CONFIG_FILE)) {
        log.warn("skill folders come from the configuration of the change", {
          file: ConfigLoader.CONFIG_FILE,
          base: change.targetSha,
        });
      }

      for (const folder of paths) {
        if (await this.differs(change.targetSha, change.headSha, folder)) {
          log.warn("skills of the change are not in force", { folder, base: change.targetSha });
        }
      }
    } catch (error) {
      if (!(error instanceof GitError || error instanceof GitTimeoutError)) throw error;

      log.warn("skill folders not compared", { base: change.targetSha, reason: error.message });
    }

    return {};
  }

  /** Whether the commits `target` and `head` hold another entry, or one of them none, at `path`. */
  private async differs(target: string, head: string, path: string): Promise<boolean> {
    const atTarget = await this.git.treeEntry(target, path);
    const atHead = await this.git.treeEntry(head, path);

    return atTarget?.kind !== atHead?.kind || atTarget?.id !== atHead?.id;
  }
}
