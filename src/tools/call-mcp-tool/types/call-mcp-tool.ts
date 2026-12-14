import type { z } from "zod";
import type { callMcpToolInput } from "../schemas/call-mcp-tool-schema.ts";

export type CallMcpToolInput = z.infer<typeof callMcpToolInput>;
