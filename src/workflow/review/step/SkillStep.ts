import { Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { Git } from "../../../capability/git/Git.ts";
import { GitError } from "../../../capability/git/GitError.ts";
import { GitTimeoutError } from "../../../capability/git/GitTimeoutError.ts";
import { McpServers } from "../../../capability/mcp/McpServers.ts";
import { Skills } from "../../../capability/skills/Skills.ts";
import type { SkillStepNeeds } from "../types/review-workflow.ts";

@Service()
export class SkillStep {
  @Use(Skills)
  private readonly skills!: Skills;

  @Use(McpServers)
  private readonly servers!: McpServers;

  @Use(Git)
  private readonly git!: Git;

  public async execute(state: SkillStepNeeds) {
    const { change, config, log } = state;
    const { skills } = this;
    const { paths } = config.skills;

    await this.servers.connect(config.mcp);

    for (const server of this.servers.states) {
      if (server.connected) log.info("mcp server connected", { server: server.name });
      else log.warn("mcp server left out", { server: server.name, reason: server.reason });
    }

    await skills.open(change.targetSha, paths, this.servers.skillSources(), state.central);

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
