import type { Env } from "../../app/types/app.ts";
import type { McpServerConfig } from "../config/types/config.ts";

/** The token of `server` as its header sends it and redaction looks for it: trimmed, or undefined when it is not set or blank. */
export function mcpToken(env: Env, server: McpServerConfig): string | undefined {
  const token = server.token_env === undefined ? undefined : env[server.token_env]?.trim();

  return token === "" ? undefined : token;
}

export function withoutToken(text: string, token: string | undefined): string {
  return token === undefined ? text : text.replaceAll(token, "[token]");
}
