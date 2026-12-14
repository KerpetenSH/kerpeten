import { Capability, ToolError, Use } from "@kerpetensh/harness-kit";
import type { ListedMcpTool } from "@kerpetensh/harness-kit/mcp";
import { RunKeys } from "../../app/RunKeys.ts";
import type { Logger } from "../../log/Logger.ts";
import { cut, errorMessage } from "../../text/text-utils.ts";
import type { McpServerConfig } from "../config/types/config.ts";
import { Permission } from "../Permission.ts";
import { McpServers } from "./McpServers.ts";
import { mcpResultText, mcpToolChoice } from "./mcp-utils.ts";
import type { McpToolChoice, McpToolOutcome, McpToolReport, OfferedMcpTool } from "./types/mcp.ts";

/** The tools of the MCP servers that the models are offered, and their calls. Read before `choose`, it throws. */
@Capability({
  name: "mcp-tools",
  description:
    "Calls the tools that .kerpeten.yml names under tools of a connected MCP server, with the arguments the model gives, and nothing else. A tool does whatever the server lets it do, which can change things on the server's side: Kerpeten cannot see whether it reads or writes. No tool is offered while the configuration comes from the change.",
  permission: Permission.MCP_SERVERS_CALL,
  scope: "run",
})
export class McpTools {
  public static readonly RESULT_MAX_CHARS = 50_000;

  public static readonly ERROR_MAX_CHARS = 2_000;

  @Use(McpServers)
  private readonly servers!: McpServers;

  @Use(RunKeys.LOG)
  private readonly log!: Logger;

  private choices: Map<string, McpToolChoice> | undefined;

  private reason: string | undefined;

  private readonly configured = new Set<string>();

  private readonly counts = new Map<string, number>();

  /** Every offered tool, in the order of the servers and of their `tools`. */
  public get offered(): readonly OfferedMcpTool[] {
    return [...this.chosen().values()].flatMap((choice) => choice.offered);
  }

  /** Why no tool is offered in this run, when the run turned them off. */
  public get off(): string | undefined {
    this.chosen();

    return this.reason;
  }

  /**
   * Chooses the offered tools of `configs` from what the connected servers list. With `off` no tool is offered and
   * each one named is left out with that reason.
   */
  public choose(configs: readonly McpServerConfig[], off: string | undefined): void {
    if (this.choices !== undefined) throw new Error("the MCP tools of the run are already chosen");

    const choices = new Map<string, McpToolChoice>();

    for (const config of configs) {
      this.configured.add(config.name);

      if (config.tools === undefined) continue;

      choices.set(config.name, this.choice(config.name, config.tools, off));
    }

    this.choices = choices;
    this.reason = off;
  }

  /** The tools of the server named `name` with their calls; `undefined` when its configuration names no `tools`. */
  public report(name: string): McpToolReport | undefined {
    const choice = this.chosen().get(name);

    if (choice === undefined) return undefined;

    return {
      tools: choice.offered.map((tool) => ({
        name: tool.name,
        calls: this.counts.get(this.key(name, tool.name)) ?? 0,
      })),
      toolsLeftOut: choice.leftOut,
    };
  }

  /**
   * Calls an offered tool and gives its result or its failure as text without any token, cut at `RESULT_MAX_CHARS` or
   * `ERROR_MAX_CHARS`. A call that may not be made is a `ToolError`.
   */
  public async call(
    server: string,
    tool: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<McpToolOutcome> {
    this.refusal(server, tool);

    const key = this.key(server, tool);

    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);

    let outcome: McpToolOutcome;

    try {
      const output = await this.servers.server(server).call(tool, input, signal);
      const shown = cut(mcpResultText(this.servers.redactedValue(output)), McpTools.RESULT_MAX_CHARS);

      outcome = { ok: true, ...shown };
    } catch (error) {
      const shown = cut(this.servers.redacted(errorMessage(error)), McpTools.ERROR_MAX_CHARS);

      outcome = { ok: false, ...shown };
    }

    this.log.info("mcp tool called", { server, tool, ok: outcome.ok, cut: outcome.cut });

    return outcome;
  }

  private choice(server: string, names: readonly string[], off: string | undefined): McpToolChoice {
    if (off !== undefined) return { offered: [], leftOut: names.map((name) => ({ name, reason: off })) };

    if (!this.connected(server)) {
      return { offered: [], leftOut: names.map((name) => ({ name, reason: "the MCP server did not connect" })) };
    }

    const named = this.servers
      .server(server)
      .listed.filter((tool) => names.includes(tool.name))
      .map((tool) => this.redactedTool(tool));

    return mcpToolChoice(server, names, named);
  }

  private redactedTool(tool: ListedMcpTool): ListedMcpTool {
    return {
      name: tool.name,
      description: tool.description === undefined ? undefined : this.servers.redacted(tool.description),
      inputSchema: this.servers.redactedValue(tool.inputSchema),
    };
  }

  private refusal(server: string, tool: string): void {
    const choices = this.chosen();
    const choice = choices.get(server);

    if (choice === undefined && this.configured.has(server)) {
      throw new ToolError(`the MCP server ${server} offers no tools: its configuration names none`);
    }

    if (choice === undefined) {
      const named = [...choices.entries()].filter(([, held]) => held.offered.length > 0).map(([name]) => name);

      throw new ToolError(
        `no MCP server is named ${server}; the servers with tools are ${named.length === 0 ? "none" : named.join(", ")}`,
      );
    }

    if (choice.offered.length === 0)
      throw new ToolError(`the MCP server ${server} offers no tools: ${this.none(server)}`);

    if (!choice.offered.some((offered) => offered.name === tool)) {
      throw new ToolError(
        `the MCP server ${server} offers no tool ${tool}; it offers ${choice.offered.map((offered) => offered.name).join(", ")}`,
      );
    }
  }

  private none(server: string): string {
    if (this.reason !== undefined) return this.reason;

    if (!this.connected(server)) return "it did not connect";

    return "none of the tools its configuration names is offered";
  }

  private connected(server: string): boolean {
    return this.servers.states.some((state) => state.name === server && state.connected);
  }

  private chosen(): Map<string, McpToolChoice> {
    if (this.choices === undefined) throw new Error("the MCP tools of the run are read before the run chose them");

    return this.choices;
  }

  private key(server: string, tool: string): string {
    return `${server}/${tool}`;
  }
}
