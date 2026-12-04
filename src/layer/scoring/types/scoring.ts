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
 * `open_question` is the one question whose answer would settle the finding; it is left out when the judge named none.
 */
export interface JudgeFacts {
  readonly verdict: Verdict;
  readonly impact: Impact;
  readonly trigger: Trigger;
  readonly fix_effort: FixEffort;
  readonly origin: Origin;
  readonly open_question?: string;
}

/** `verdict` is the verdict that counted; `judge_verdict` is the judge's own, there only when it differs. */
export interface CountedVerdict {
  readonly verdict: Verdict;
  readonly judge_verdict?: Verdict;
}

export interface FactSentences {
  readonly trigger_condition?: string;
  readonly origin_evidence?: string;
}

export type ScoredAction = Extract<Finding["action"], "inline" | "summary" | "stored">;

/**
 * What the scorer derives from the facts of a finding and the reviewer's category; nothing of it comes from a model.
 */
export interface Scored {
  readonly score: number;
  readonly priority: Priority;
  readonly action: ScoredAction;
}

export type ScoringConfig = Pick<KerpetenConfig, "scoring" | "thresholds">;

export type PointTable = Readonly<Record<string, number>>;
