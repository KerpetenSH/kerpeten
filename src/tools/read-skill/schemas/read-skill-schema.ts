import { z } from "zod";
import { lineNumber, toolPath } from "../../schemas/tool-input-schema.ts";

export const readSkillInput = z.strictObject({
  skill: z.string().min(1).max(512),
  file: toolPath.optional(),
  start_line: lineNumber.optional(),
  end_line: lineNumber.optional(),
});
