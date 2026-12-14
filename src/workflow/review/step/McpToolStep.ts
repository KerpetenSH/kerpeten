import { Service } from "@asenajs/ioc";
import { HarnessWiring, type PermissionGrant, type StepContext, Use } from "@kerpetensh/harness-kit";
import { McpTools } from "../../../capability/mcp/McpTools.ts";
import { Permission } from "../../../capability/Permission.ts";
import { ReviewerHarness } from "../../../harnesses/review/ReviewerHarness.ts";
import type { ConfigSource, McpToolStepNeeds } from "../types/review-workflow.ts";

/** Chooses the tools of the connected MCP servers that the reviewer and the judge are offered. */
@Service()
export class McpToolStep {
  @Use(McpTools)
  private readonly tools!: McpTools;

  public execute(state: McpToolStepNeeds, context: StepContext) {
    const { config, configSource, log } = state;
    const off = this.off(configSource, context.run.grant);

    this.tools.choose(config.mcp, off);

    const named = config.mcp.filter((server) => server.tools !== undefined);

    if (off !== undefined && named.length > 0) log.warn("mcp tools off", { reason: off });

    for (const server of named) {
      if (off !== undefined) continue;

      for (const left of this.tools.report(server.name)?.toolsLeftOut ?? []) {
        log.warn("mcp tool left out", { server: server.name, tool: left.name, reason: left.reason });
      }
    }

    for (const tool of this.tools.offered) {
      log.info("mcp tool offered", { server: tool.server, tool: tool.name });

      if (tool.descriptionCut) log.warn("mcp tool description cut", { server: tool.server, tool: tool.name });
    }

    return { mcpToolList: this.tools.offered };
  }

  private off(source: ConfigSource, grant: PermissionGrant): string | undefined {
    if (source.from === "change") return "the configuration comes from the change";

    if (!HarnessWiring.given(ReviewerHarness, grant).includes(Permission.MCP_SERVERS_CALL)) {
      return `the permission group ${grant.group} does not give ${Permission.MCP_SERVERS_CALL}`;
    }

    return undefined;
  }
}
