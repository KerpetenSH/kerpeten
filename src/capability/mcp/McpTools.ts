import {
  Capability,
  DataFence,
  defineTool,
  type ToolClass,
  ToolError,
  type ToolJsonSchema,
  Use,
} from "@kerpetensh/harness-kit";
import type { ListedMcpTool } from "@kerpetensh/harness-kit/mcp";
import { RunKeys } from "../../app/RunKeys.ts";
import type { Logger } from "../../log/Logger.ts";
import { cut, errorMessage } from "../../text/text-utils.ts";
import type { McpServerConfig } from "../config/types/config.ts";
import { Permission } from "../Permission.ts";
import { McpServers } from "./McpServers.ts";
import { mcpFittingTool, mcpModelToolName, mcpResultText, mcpToolMisfit } from "./mcp-utils.ts";
import type {
  FittingMcpTool,
  LeftOutMcpTool,
  McpToolChoice,
  McpToolOutcome,
  McpToolReport,
  OfferedMcpTool,
} from "./types/mcp.ts";

/** The tools of the MCP servers that the models are offered, each a model tool of its own, and their calls. */
@Capability({
  name: "mcp-tools",
  description:
    "Calls the tools that .kerpeten.yml names under tools of a connected MCP server, each offered to the models as a tool of its own, with the arguments the model gives, and nothing else. A tool does whatever the server lets it do, which can change things on the server's side: Kerpeten cannot see whether it reads or writes. No tool is offered while the configuration comes from the change.",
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

  private readonly counts = new Map<string, number>();

  /** Every offered tool, in the order of the servers and of their `tools`. Read before `choose`, it throws. */
  public get offered(): readonly OfferedMcpTool[] {
    return [...this.chosen().values()].flatMap((choice) => choice.offered);
  }

  /** The model tools of the offered tools, for the runs of the reviewer and the judge. */
  public get toolClasses(): readonly ToolClass[] {
    return this.offered.map((tool) => tool.toolClass);
  }

  /** Why no tool is offered in this run, when the run turned them off. */
  public get off(): string | undefined {
    this.chosen();

    return this.reason;
  }

  /**
   * Chooses the offered tools of `configs` from what the connected servers list. With `off` none is offered. `taken`
   * maps each tool name the models already have to who has it; a tool whose name is taken is left out.
   */
  public choose(
    configs: readonly McpServerConfig[],
    off: string | undefined,
    taken: ReadonlyMap<string, string>,
  ): void {
    if (this.choices !== undefined) throw new Error("the MCP tools of the run are already chosen");

    const holders = new Map(taken);
    const choices = new Map<string, McpToolChoice>();

    for (const config of configs) {
      if (config.tools === undefined) continue;

      choices.set(config.name, this.choice(config.name, config.tools, off, holders));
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
   * Calls the offered tool `tool` of `server` and gives its result fenced as the server's data, without any token and
   * cut at `RESULT_MAX_CHARS`; a failure is a `ToolError` fenced the same way and cut at `ERROR_MAX_CHARS`.
   */
  public async answer(server: string, tool: string, input: unknown, signal: AbortSignal): Promise<string> {
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      throw new ToolError(`the input of the MCP tool ${server}/${tool} must be an object`);
    }

    const outcome = await this.call(server, tool, input as Record<string, unknown>, signal);
    const fence = new DataFence(crypto.randomUUID());
    const what = outcome.ok ? "Result" : "Error";
    const limit = outcome.ok ? McpTools.RESULT_MAX_CHARS : McpTools.ERROR_MAX_CHARS;
    const from = `${server}/${tool}`;

    const text = fence.render([
      outcome.cut
        ? `${what} of the MCP tool ${from} (cut at ${limit} characters):`
        : `${what} of the MCP tool ${from}:`,
      fence.block(outcome.ok ? "mcp-result" : "mcp-error", outcome.text),
    ]);

    if (!outcome.ok) throw new ToolError(text);

    return text;
  }

  private async call(
    server: string,
    tool: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<McpToolOutcome> {
    if (!this.offered.some((offered) => offered.server === server && offered.name === tool)) {
      throw new Error(`the MCP tool ${server}/${tool} is not offered in this run`);
    }

    const key = this.key(server, tool);

    this.counts.set(key, (this.counts.get(key) ?? 0) + 1);

    let outcome: McpToolOutcome;

    try {
      const output = await this.servers.server(server).call(tool, input, signal);
      const text = this.servers.redacted(mcpResultText(this.servers.redactedValue(output)));
      const shown = cut(text, McpTools.RESULT_MAX_CHARS);

      outcome = { ok: true, ...shown };
    } catch (error) {
      const shown = cut(this.servers.redacted(errorMessage(error)), McpTools.ERROR_MAX_CHARS);

      outcome = { ok: false, ...shown };
    }

    this.log.info("mcp tool called", { server, tool, ok: outcome.ok, cut: outcome.cut });

    return outcome;
  }

  private choice(
    server: string,
    names: readonly string[],
    off: string | undefined,
    holders: Map<string, string>,
  ): McpToolChoice {
    if (off !== undefined) return { offered: [], leftOut: names.map((name) => ({ name, reason: off })) };

    if (!this.connected(server)) {
      return { offered: [], leftOut: names.map((name) => ({ name, reason: "the MCP server did not connect" })) };
    }

    const listed = this.servers.server(server).listed;
    const offered: OfferedMcpTool[] = [];
    const leftOut: LeftOutMcpTool[] = [];

    for (const name of names) {
      const made = this.offer(server, name, listed, holders);

      if ("reason" in made) leftOut.push(made);
      else offered.push(made);
    }

    return { offered, leftOut };
  }

  private offer(
    server: string,
    name: string,
    listed: readonly ListedMcpTool[],
    holders: Map<string, string>,
  ): OfferedMcpTool | LeftOutMcpTool {
    const tool = listed.find((candidate) => candidate.name === name);

    if (tool === undefined) return { name, reason: "the server does not list this tool" };

    try {
      return this.offerListed(server, tool, holders);
    } catch (error) {
      return { name, reason: `it cannot be offered: ${this.servers.redacted(errorMessage(error))}` };
    }
  }

  private offerListed(
    server: string,
    listed: ListedMcpTool,
    holders: Map<string, string>,
  ): OfferedMcpTool | LeftOutMcpTool {
    const misfit = mcpToolMisfit(listed);

    if (misfit !== undefined) return { name: listed.name, reason: misfit };

    const tool = mcpFittingTool(server, this.redactedTool(listed));
    const toolName = mcpModelToolName(tool.server, tool.name);
    const holder = holders.get(toolName);

    if (holder !== undefined) return { name: tool.name, reason: `its tool name ${toolName} is taken by ${holder}` };

    let toolClass: ToolClass;

    try {
      toolClass = this.toolClass(tool, toolName);
    } catch (error) {
      return {
        name: tool.name,
        reason: `the input schema cannot be a tool's: ${this.servers.redacted(errorMessage(error))}`,
      };
    }

    holders.set(toolName, `the tool ${tool.name} of the MCP server ${tool.server}`);

    return { ...tool, toolName, toolClass };
  }

  private toolClass(tool: FittingMcpTool, toolName: string): ToolClass {
    const { server, name } = tool;

    return defineTool({
      name: toolName,
      description: `Tool ${name} of the MCP server ${server}. ${tool.description}`.trimEnd(),
      inputJsonSchema: tool.inputSchema as ToolJsonSchema,
      uses: { tools: McpTools },
      execute: (input, { uses, signal }) => uses.tools.answer(server, name, input, signal),
    });
  }

  private redactedTool(tool: ListedMcpTool): ListedMcpTool {
    return {
      name: tool.name,
      description: tool.description === undefined ? undefined : this.servers.redacted(tool.description),
      inputSchema: this.servers.redactedValue(tool.inputSchema),
    };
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
