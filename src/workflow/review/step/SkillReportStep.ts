import { Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { McpServers } from "../../../capability/mcp/McpServers.ts";
import { McpTools } from "../../../capability/mcp/McpTools.ts";
import { Skills } from "../../../capability/skills/Skills.ts";
import type { SkillReport } from "../types/review-workflow.ts";

@Service()
export class SkillReportStep {
  @Use(Skills)
  private readonly opened!: Skills;

  @Use(McpServers)
  private readonly servers!: McpServers;

  @Use(McpTools)
  private readonly tools!: McpTools;

  public execute(_state: object) {
    const skills: SkillReport = {
      uses: this.opened.uses(),
      skipped: this.opened.skipped,
      unlisted: this.opened.unlisted,
      servers: this.servers.states.map((server) => {
        const unlisted = this.opened.unlisted.find((source) => source.origin === server.name);

        return {
          ...server,
          skills: this.opened.entries.filter((entry) => entry.origin === server.name).length,
          ...(unlisted === undefined ? {} : { reason: unlisted.reason }),
          ...this.tools.report(server.name),
        };
      }),
      ...(this.tools.off === undefined ? {} : { toolsOff: this.tools.off }),
    };

    return { skills };
  }
}
