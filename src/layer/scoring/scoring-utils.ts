import type { JudgeFacts, Verdict } from "./types/scoring.ts";

export function countedVerdict(facts: Pick<JudgeFacts, "verdict" | "trigger">): Verdict {
  return facts.verdict === "verified" && facts.trigger === "unknown" ? "unverified" : facts.verdict;
}
