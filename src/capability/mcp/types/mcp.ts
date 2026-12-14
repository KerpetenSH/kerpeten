import type { ToolClass } from "@kerpetensh/harness-kit";

/** A configured MCP server of the run: whether it connected, and the reason it was left out when it did not. */
export interface McpServerState {
  readonly name: string;
  readonly connected: boolean;
  readonly reason?: string;
}

/** A tool of an MCP server that its configuration names and that fits, as the server lists it; a long description is cut. */
export interface FittingMcpTool {
  readonly server: string;
  readonly name: string;
  readonly description: string;
  readonly descriptionCut: boolean;
  readonly inputSchema: unknown;
}

/** A fitting tool that the models are offered as the model tool `toolName`, made by `toolClass`. */
export interface OfferedMcpTool extends FittingMcpTool {
  readonly toolName: string;
  readonly toolClass: ToolClass;
}

/** What the tools one server names came to before they became model tools: those that fit and those left out. */
export interface McpToolCandidates {
  readonly fitting: readonly FittingMcpTool[];
  readonly leftOut: readonly LeftOutMcpTool[];
}

/** What one call of an MCP tool gave: whether it went well, its text without any token, and whether the text was cut. */
export interface McpToolOutcome {
  readonly ok: boolean;
  readonly text: string;
  readonly cut: boolean;
}

/** A tool that `tools` of a server names and that is not offered, with the reason. */
export interface LeftOutMcpTool {
  readonly name: string;
  readonly reason: string;
}

/** What became of the tools one server names: those offered and those left out. */
export interface McpToolChoice {
  readonly offered: readonly OfferedMcpTool[];
  readonly leftOut: readonly LeftOutMcpTool[];
}

/** An offered tool of a server and how often the models called it. */
export interface McpToolUse {
  readonly name: string;
  readonly calls: number;
}

/** The tools of a server whose configuration names `tools`: those offered with their calls, and those left out. */
export interface McpToolReport {
  readonly tools: readonly McpToolUse[];
  readonly toolsLeftOut: readonly LeftOutMcpTool[];
}
