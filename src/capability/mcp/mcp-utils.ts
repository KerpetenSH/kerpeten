import type { ListedMcpTool } from "@kerpetensh/harness-kit/mcp";
import type { Env } from "../../app/types/app.ts";
import { cut } from "../../text/text-utils.ts";
import type { McpServerConfig } from "../config/types/config.ts";
import type { LeftOutMcpTool, McpToolChoice, OfferedMcpTool } from "./types/mcp.ts";

const MAX_DESCRIPTION_CHARS = 1024;

const MAX_SCHEMA_CHARS = 4096;

/** The token of `server` as its header sends it and redaction looks for it: trimmed, or undefined when it is not set or blank. */
export function mcpToken(env: Env, server: McpServerConfig): string | undefined {
  const token = server.token_env === undefined ? undefined : env[server.token_env]?.trim();

  return token === "" ? undefined : token;
}

/** `text` with each of `tokens` replaced by `[token]`, the longest first so that no part of a longer token is left. */
export function withoutTokens(text: string, tokens: readonly string[]): string {
  return [...tokens]
    .sort((a, b) => b.length - a.length)
    .reduce((left, token) => left.replaceAll(token, "[token]"), text);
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

/**
 * The tools of `names` that `server` offers from its `listed` tools, in the order of `names`. A tool it does not list
 * and one whose input schema is too large are left out; a long description is cut and marked.
 */
export function mcpToolChoice(
  server: string,
  names: readonly string[],
  listed: readonly ListedMcpTool[],
): McpToolChoice {
  const offered: OfferedMcpTool[] = [];
  const leftOut: LeftOutMcpTool[] = [];

  for (const name of names) {
    const tool = listed.find((candidate) => candidate.name === name);

    if (tool === undefined) {
      leftOut.push({ name, reason: "the server does not list this tool" });

      continue;
    }

    if ((JSON.stringify(tool.inputSchema) ?? "").length > MAX_SCHEMA_CHARS) {
      leftOut.push({ name, reason: `its input schema is larger than ${MAX_SCHEMA_CHARS} characters as JSON` });

      continue;
    }

    const description = cut(tool.description ?? "", MAX_DESCRIPTION_CHARS);

    offered.push({
      server,
      name,
      description: description.cut
        ? `${description.text} [description cut at ${MAX_DESCRIPTION_CHARS} characters]`
        : description.text,
      descriptionCut: description.cut,
      inputSchema: tool.inputSchema,
    });
  }

  return { offered, leftOut };
}

/** What an MCP tool gave as text: a text as it is, any other value as JSON. */
export function mcpResultText(output: unknown): string {
  return typeof output === "string" ? output : (JSON.stringify(output) ?? "");
}
