import { Inject } from "@asenajs/ioc";
import { Capability, type SkillSource } from "@kerpetensh/harness-kit";
import { McpServer } from "@kerpetensh/harness-kit/mcp";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { errorMessage } from "../../text/text-utils.ts";
import type { McpServerConfig } from "../config/types/config.ts";
import { Permission } from "../Permission.ts";
import { mcpToken, redactedValue, withoutTokens } from "./mcp-utils.ts";
import { RedactedSkillSource } from "./RedactedSkillSource.ts";
import type { McpServerState } from "./types/mcp.ts";

/** The MCP servers of the run. A server that does not connect is left out with its reason; `close` ends them all. */
@Capability({
  name: "mcp-servers",
  description:
    "Connects over HTTP to the MCP servers that .kerpeten.yml names under mcp, with the token of token_env as a bearer token, and gives their skills to the skills of the run; they are closed when the review ends. Reading a skill of a server needs this permission.",
  permission: Permission.MCP_SERVERS_READ,
  scope: "run",
})
export class McpServers {
  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  private connected: McpServer[] | undefined;

  private readonly tokens = new Map<string, string | undefined>();

  private readonly found: McpServerState[] = [];

  public get states(): readonly McpServerState[] {
    return this.found;
  }

  public async connect(configs: readonly McpServerConfig[]): Promise<void> {
    if (this.connected !== undefined) throw new Error("the MCP servers of the run are already connected");

    this.connected = [];

    const built = configs.map((config) => this.build(config));
    const settled = await Promise.allSettled(built.map((server) => server.connect()));

    for (const [index, server] of built.entries()) {
      const outcome = settled[index];

      if (outcome?.status === "fulfilled") {
        this.connected.push(server);
        this.found.push({ name: server.name, connected: true });
      } else {
        const reason = this.redacted(errorMessage(outcome?.reason));

        this.found.push({ name: server.name, connected: false, reason });
      }
    }
  }

  /** The skill sources of the connected servers, whose messages never hold a token of any configured server. */
  public skillSources(): SkillSource[] {
    return (this.connected ?? []).map((server) => new RedactedSkillSource(server.skillSource(), this.allTokens()));
  }

  /** The connected server named `name`; throws when no such server connected. */
  public server(name: string): McpServer {
    const server = this.connected?.find((candidate) => candidate.name === name);

    if (server === undefined) throw new Error(`the MCP server ${name} is not connected`);

    return server;
  }

  /** `text` with the token of every configured server replaced, as every text from a server must be before it is shown. */
  public redacted(text: string): string {
    return withoutTokens(text, this.allTokens());
  }

  /** A copy of the JSON `value` from a server with the token of every configured server replaced in each string. */
  public redactedValue(value: unknown): unknown {
    return redactedValue(value, this.allTokens());
  }

  /** Closes every connected server; throws naming the servers that did not close. */
  public async close(): Promise<void> {
    const servers = this.connected ?? [];
    const settled = await Promise.allSettled(servers.map((server) => server.close()));
    const failed = servers.filter((_server, index) => settled[index]?.status === "rejected");

    if (failed.length > 0) {
      throw new Error(`the MCP servers ${failed.map((server) => server.name).join(", ")} did not close`);
    }
  }

  protected timeLimitMs(): number {
    return McpServer.TIMEOUT_MS;
  }

  private allTokens(): string[] {
    return [...this.tokens.values()].filter((token) => token !== undefined);
  }

  private build(config: McpServerConfig): McpServer {
    const token = mcpToken(this.env, config);
    const headers: Record<string, string> = token === undefined ? {} : { Authorization: `Bearer ${token}` };

    this.tokens.set(config.name, token);

    return new McpServer({ name: config.name, transport: { url: config.url, headers }, timeoutMs: this.timeLimitMs() });
  }
}
