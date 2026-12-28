import { z } from "zod";
import type { Finding } from "../../../api/types/api.generated.ts";
import { lineNumber } from "../../../tools/schemas/tool-input-schema.ts";
import { evidence } from "../../schemas/evidence-schema.ts";

const CATEGORIES = [
  "bug",
  "security",
  "concurrency",
  "error_handling",
  "contract",
  "performance",
  "convention",
] as const satisfies readonly Finding["category"][];

export const reviewerFinding = z.strictObject({
  file: z.string(),
  start_line: lineNumber,
  end_line: lineNumber,
  category: z.enum(CATEGORIES),
  title: z.string(),
  body: z.string(),
  fix: z.string().refine((text) => text.trim() !== "", "the fix is empty"),
  evidence: z.array(evidence).min(1),
});
