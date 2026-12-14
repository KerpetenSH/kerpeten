import { Inject, Service } from "@asenajs/ioc";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { ConfigLoader } from "../../capability/config/ConfigLoader.ts";
import type { McpServerConfig } from "../../capability/config/types/config.ts";
import { ModelKeys } from "./ModelKeys.ts";

/** Checks before any request that each MCP server is trusted and has its token. */
@Service("kerpeten:mcp-trust")
export class McpTrust {
  public static readonly NO_TOKEN = "MCP";

  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  @Inject(ModelKeys)
  private readonly keys!: ModelKeys;

  public problems(servers: readonly McpServerConfig[]): string[] {
    const problems: string[] = [];

    for (const server of servers) {
      const entry = `${server.token_env ?? McpTrust.NO_TOKEN}=${server.url}`;

      if (!this.keys.trusts(entry)) {
        problems.push(
          `${ConfigLoader.CONFIG_FILE} names the MCP server ${server.name} at ${server.url}; if you trust it, add "${entry}" to ${ModelKeys.TRUSTED_ENDPOINTS_ENV}`,
        );

        continue;
      }

      const token = server.token_env === undefined ? undefined : this.env[server.token_env];

      if (server.token_env !== undefined && (token === undefined || token.trim() === "")) {
        problems.push(`the token of the MCP server ${server.name} is missing; set ${server.token_env}`);
      }
    }

    return problems;
  }
}
