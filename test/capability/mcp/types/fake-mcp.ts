/**
 * How a fake MCP server behaves: `skills` serves its skills, `plain` has no Skills extension, `slow` answers late,
 * `echo` refuses each request with the authorization header in the error body, `tampered` serves files unlike its listing.
 */
export type FakeMcpMode = "skills" | "plain" | "slow" | "echo" | "tampered";

/** A skill of a fake MCP server: its path, its description and its files besides `SKILL.md`. */
export interface FakeMcpSkill {
  readonly path: string;
  readonly description: string;
  readonly body: string;
  readonly files?: Readonly<Record<string, string>>;
}

/** A request a fake MCP server got; a `tools/call` also has the tool and its arguments. */
export interface FakeMcpRequest {
  readonly method: string;
  readonly authorization: string | null;
  readonly tool?: string;
  readonly arguments?: unknown;
}
