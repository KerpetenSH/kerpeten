import { z } from "zod";
import { FactLabels } from "../../../layer/scoring/FactLabels.ts";
import { evidence } from "../../schemas/evidence-schema.ts";

const NOT_APPLICABLE = "n/a";

const sentence = z
  .string()
  .refine((text) => text.trim() !== "", "the sentence is empty")
  .nullable()
  .optional();

/** An answer that breaks a rule between the facts fails and is never repaired. */
const labels = {
  impact: z.enum(FactLabels.IMPACTS),
  trigger: z.enum(FactLabels.TRIGGERS),
  fix_effort: z.enum(FactLabels.FIX_EFFORTS),
  verdict: z.enum(FactLabels.VERDICTS),
  origin: z.enum(FactLabels.ORIGINS),
  trigger_condition: sentence,
  origin_evidence: sentence,
  open_question: sentence,
};

const grounds = {
  rationale: z.string().refine((text) => text.trim() !== "", "the rationale is empty"),
  evidence: z.array(evidence).min(1),
};

const standard = z.strictObject({ ...labels, ...grounds });

const consistent = z.superRefine<z.infer<typeof standard>>((answer, context) => {
  const cosmetic = answer.impact === "cosmetic";

  for (const field of ["trigger", "fix_effort"] as const) {
    if (cosmetic === (answer[field] === NOT_APPLICABLE)) continue;

    context.addIssue({
      code: "custom",
      path: [field],
      message: cosmetic
        ? `impact cosmetic takes ${field} ${NOT_APPLICABLE}`
        : `${field} ${NOT_APPLICABLE} is only for impact cosmetic`,
    });
  }

  if ((answer.trigger === "unusual" || answer.trigger === "extreme") && (answer.trigger_condition ?? null) === null) {
    context.addIssue({
      code: "custom",
      path: ["trigger_condition"],
      message: `trigger ${answer.trigger} needs a trigger_condition`,
    });
  }

  if ((answer.origin === "pre_existing" || answer.origin === "worsened") && (answer.origin_evidence ?? null) === null) {
    context.addIssue({
      code: "custom",
      path: ["origin_evidence"],
      message: `origin ${answer.origin} needs an origin_evidence`,
    });
  }
});

export const judgeOutput = standard.check(consistent);

export const evidenceFirstOutput = z
  .strictObject({ evidence: grounds.evidence, rationale: grounds.rationale, ...labels })
  .check(consistent);
