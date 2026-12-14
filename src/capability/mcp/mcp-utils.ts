import type { ListedMcpTool } from "@kerpetensh/harness-kit/mcp";
import type { Env } from "../../app/types/app.ts";
import { cut } from "../../text/text-utils.ts";
import type { McpServerConfig } from "../config/types/config.ts";
import type { FittingMcpTool } from "./types/mcp.ts";

const MAX_DESCRIPTION_CHARS = 1024;

const MAX_SCHEMA_CHARS = 4096;

/** The token of `server` as its header sends it and redaction looks for it: trimmed, or undefined when it is not set or blank. */
export function mcpToken(env: Env, server: McpServerConfig): string | undefined {
  const token = server.token_env === undefined ? undefined : env[server.token_env]?.trim();

  return token === "" ? undefined : token;
}

/**
 * `text` with each of `tokens`, as it is and as JSON escapes it inside a string, replaced by `[token]`, the longest
 * first so that no part of a longer token is left.
 */
export function withoutTokens(text: string, tokens: readonly string[]): string {
  const forms = tokens.flatMap((token) => {
    const escaped = JSON.stringify(token).slice(1, -1);

    return escaped === token ? [token] : [token, escaped];
  });

  return forms.sort((a, b) => b.length - a.length).reduce((left, form) => left.replaceAll(form, "[token]"), text);
}

/** A copy of the JSON `value` whose every string, keys included, holds none of `tokens`. */
export function redactedValue(value: unknown, tokens: readonly string[]): unknown {
  if (typeof value === "string") return withoutTokens(value, tokens);

  if (Array.isArray(value)) return value.map((item) => redactedValue(item, tokens));

  if (value === null || typeof value !== "object") return value;

  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [withoutTokens(key, tokens), redactedValue(item, tokens)]),
  );
}

/** The name of the model tool for the tool `tool` of `server`: every character a tool name cannot hold is `_`, at most 64. */
export function mcpModelToolName(server: string, tool: string): string {
  return `${server}_${tool}`.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
}

/** Why the listed `tool` is left out before it is copied: an input schema too large as JSON; undefined when it fits. */
export function mcpToolMisfit(tool: ListedMcpTool): string | undefined {
  if ((JSON.stringify(tool.inputSchema) ?? "").length <= MAX_SCHEMA_CHARS) return undefined;

  return `its input schema is larger than ${MAX_SCHEMA_CHARS} characters as JSON`;
}

/** The redacted listed `tool` of `server` as the models are offered it, its long description cut and marked. */
export function mcpFittingTool(server: string, tool: ListedMcpTool): FittingMcpTool {
  const description = cut(tool.description ?? "", MAX_DESCRIPTION_CHARS);

  return {
    server,
    name: tool.name,
    description: description.cut
      ? `${description.text} [description cut at ${MAX_DESCRIPTION_CHARS} characters]`
      : description.text,
    descriptionCut: description.cut,
    inputSchema: tool.inputSchema,
  };
}

/** What an MCP tool gave as text: a text as it is, any other value as JSON. */
export function mcpResultText(output: unknown): string {
  return typeof output === "string" ? output : (JSON.stringify(output) ?? "");
}
