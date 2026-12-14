import { Capability } from "@kerpetensh/harness-kit";
import { McpServers } from "../../../src/capability/mcp/McpServers.ts";
import { Permission } from "../../../src/capability/Permission.ts";

@Capability({
  name: "mcp-servers",
  description: "The MCP servers of a test, with a short time limit.",
  permission: Permission.MCP_SERVERS_READ,
  scope: "run",
})
export class QuickMcpServers extends McpServers {
  public static readonly SHORT_MS = 500;

  protected override timeLimitMs(): number {
    return QuickMcpServers.SHORT_MS;
  }
}
