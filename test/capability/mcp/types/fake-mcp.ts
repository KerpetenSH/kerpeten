/**
 * How a fake MCP server behaves: `plain` has no Skills extension, `slow` answers late, `echo` puts the authorization
 * header in its error, `tampered` and `swapped` list a size or digest unlike the file, `unlisted` fails skills/list.
 */
export type FakeMcpMode = "skills" | "plain" | "slow" | "echo" | "tampered" | "swapped" | "unlisted";

/** A skill of a fake MCP server: its path, its description and its files besides `SKILL.md`. */
export interface FakeMcpSkill {
  readonly path: string;
  readonly description: string;
  readonly body: string;
  readonly files?: Readonly<Record<string, string>>;
}

/** A request the fake got: its HTTP verb, URL, JSON-RPC method (empty for no POST) and headers; a `tools/call` also has its tool and arguments. */
export interface FakeMcpRequest {
  readonly verb: string;
  readonly url: string;
  readonly method: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly tool?: string;
  readonly arguments?: unknown;
}
