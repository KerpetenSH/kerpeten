/** A configured MCP server of the run: whether it connected, and the reason it was left out when it did not. */
export interface McpServerState {
  readonly name: string;
  readonly connected: boolean;
  readonly reason?: string;
}

/** A tool of an MCP server that the models are offered, as the server lists it; a long description is cut and marked. */
export interface OfferedMcpTool {
  readonly server: string;
  readonly name: string;
  readonly description: string;
  readonly descriptionCut: boolean;
  readonly inputSchema: unknown;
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
