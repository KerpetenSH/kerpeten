import { z } from "zod";

export const callMcpToolInput = z.strictObject({
  server: z.string().min(1).max(32),
  tool: z.string().min(1).max(64),
  arguments: z.record(z.string(), z.unknown()).default(() => ({})),
});
