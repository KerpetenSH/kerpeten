/** A configured MCP server of the run: whether it connected, and the reason it was left out when it did not. */
export interface McpServerState {
  readonly name: string;
  readonly connected: boolean;
  readonly reason?: string;
}
