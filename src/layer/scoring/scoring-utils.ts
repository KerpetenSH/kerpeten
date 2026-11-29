import type { JudgeFacts, Verdict } from "./types/scoring.ts";

/**
 * The verdict that counts for a finding: the judge's, with one exception. With the trigger `unknown` the callers were
 * not readable, so nothing is verified, and a `verified` counts as `unverified`.
 */
export function countedVerdict(facts: Pick<JudgeFacts, "verdict" | "trigger">): Verdict {
  return facts.verdict === "verified" && facts.trigger === "unknown" ? "unverified" : facts.verdict;
}
