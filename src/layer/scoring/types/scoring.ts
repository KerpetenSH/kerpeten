import type { Finding } from "../../../api/types/api.generated.ts";
import type { KerpetenConfig } from "../../../capability/config/types/config.ts";
import type { FactLabels } from "../FactLabels.ts";

export type Impact = (typeof FactLabels.IMPACTS)[number];

export type Trigger = (typeof FactLabels.TRIGGERS)[number];

export type FixEffort = (typeof FactLabels.FIX_EFFORTS)[number];

export type Verdict = (typeof FactLabels.VERDICTS)[number];

export type Origin = (typeof FactLabels.ORIGINS)[number];

export type Priority = (typeof FactLabels.PRIORITIES)[number];

/**
 * The facts the judge marked on one finding. `open_question` is the one answerable question that would settle a
 * finding the code could not settle; it is left out when the judge named none.
 */
export interface JudgeFacts {
  readonly verdict: Verdict;
  readonly impact: Impact;
  readonly trigger: Trigger;
  readonly fix_effort: FixEffort;
  readonly origin: Origin;
  readonly open_question?: string;
}

/**
 * The verdict a scored finding carries. `verdict` is the one that counted, which the score and the action came from.
 * `judge_verdict` is the judge's own verdict, and is there only when it differs from the one that counted.
 */
export interface CountedVerdict {
  readonly verdict: Verdict;
  readonly judge_verdict?: Verdict;
}

/**
 * The sentences the judge gives beside a fact: the narrow condition of an `unusual` trigger, and what shows that a
 * `pre_existing` defect was there before the change. Each is left out when the judge gave none.
 */
export interface FactSentences {
  readonly trigger_condition?: string;
  readonly origin_evidence?: string;
}

export type ScoredAction = Extract<Finding["action"], "inline" | "summary" | "stored">;

/** What the scorer derives from the facts of a finding and the reviewer's category: nothing of it comes from a model. */
export interface Scored {
  readonly score: number;
  readonly priority: Priority;
  readonly action: ScoredAction;
}

export type ScoringConfig = Pick<KerpetenConfig, "scoring" | "thresholds">;

export type PointTable = Readonly<Record<string, number>>;
