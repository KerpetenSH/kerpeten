import { z } from "zod";
import { FactLabels } from "../../../layer/scoring/FactLabels.ts";
import { evidence } from "../../schemas/evidence-schema.ts";

const NOT_APPLICABLE = "n/a";

/**
 * One sentence the judge gives beside a fact. It is left out, or `null`, when it does not apply; a text that is there
 * is never empty.
 */
const sentence = z
  .string()
  .refine((text) => text.trim() !== "", "the sentence is empty")
  .nullable()
  .optional();

/**
 * The answer of the judge on one finding: the facts it marked, never a priority, a score or an action. The rules that
 * tie the facts together are part of the schema, so an answer that breaks one fails like any other answer that does
 * not fit: the structured request is asked again, and the finding ends with a judge error when no answer fits.
 * Nothing in an answer is repaired. The fields stand in the order the judge prompt asks about them.
 *
 * - `cosmetic` has no trigger and no fix effort: it always has `n/a` for both, and no other impact has `n/a`.
 * - `trigger: unusual` names its narrow condition in `trigger_condition`.
 * - `origin: pre_existing` says in `origin_evidence` what shows that the defect was there before the change.
 */
export const judgeOutput = z
  .strictObject({
    impact: z.enum(FactLabels.IMPACTS),
    trigger: z.enum(FactLabels.TRIGGERS),
    fix_effort: z.enum(FactLabels.FIX_EFFORTS),
    verdict: z.enum(FactLabels.VERDICTS),
    origin: z.enum(FactLabels.ORIGINS),
    trigger_condition: sentence,
    origin_evidence: sentence,
    open_question: sentence,
    rationale: z.string().refine((text) => text.trim() !== "", "the rationale is empty"),
    evidence: z.array(evidence).min(1),
  })
  .superRefine((answer, context) => {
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

    if (answer.trigger === "unusual" && (answer.trigger_condition ?? null) === null) {
      context.addIssue({
        code: "custom",
        path: ["trigger_condition"],
        message: "trigger unusual needs a trigger_condition",
      });
    }

    if (answer.origin === "pre_existing" && (answer.origin_evidence ?? null) === null) {
      context.addIssue({
        code: "custom",
        path: ["origin_evidence"],
        message: "origin pre_existing needs an origin_evidence",
      });
    }
  });
