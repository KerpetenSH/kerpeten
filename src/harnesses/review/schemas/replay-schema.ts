import { z } from "zod";
import { reviewerFinding } from "./reviewer-output-schema.ts";

export const replayCandidates = z.strictObject({
  findings: z.array(reviewerFinding).min(1),
  parts: z.array(z.number().int().min(1)),
});
