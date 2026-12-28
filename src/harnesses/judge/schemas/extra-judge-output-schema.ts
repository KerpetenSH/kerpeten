import { z } from "zod";
import { evidence } from "../../schemas/evidence-schema.ts";

export const extraJudgeOutput = z.strictObject({
  evidence: z.array(evidence).min(1),
  rationale: z.string().refine((text) => text.trim() !== "", "the rationale is empty"),
  verdict: z.enum(["valid", "not_valid"]),
});
