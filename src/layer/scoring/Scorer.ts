import { Service } from "@asenajs/ioc";
import type { ReviewerFinding } from "../../harnesses/review/types/review.ts";
import { countedVerdict } from "./scoring-utils.ts";
import type { Impact, JudgeFacts, PointTable, Priority, Scored, ScoredAction, ScoringConfig } from "./types/scoring.ts";

/**
 * Turns the facts the judge marked on a finding, and the reviewer's category, into the score (0-100), the priority
 * (P0-P3) and the action the poster takes, by the scoring config of one run. It is the one place that does so: the
 * judge never gives a priority, a score or an action. Pure: the same facts and the same config always give the same
 * result. The config is the one `ConfigLoader` checked against the schema when it loaded the file, so a bad scoring
 * config stops a review before any model call.
 *
 * The verdict that counts is the judge's, with one exception: with the trigger `unknown` the callers were not
 * readable, so nothing is verified and a `verified` counts as `unverified`.
 *
 * The score:
 *
 * - It starts from the points of the impact. A finding of the category `convention` that counts as verified is a
 *   written project rule that is broken: it starts from the convention points when its impact has fewer.
 * - The penalty of the trigger is taken off, and the penalty of a `hard` fix, which the three heaviest impacts
 *   (`security_vuln`, `data_loss`, `broken_core`) never get. The result is not below 0 and not above 100.
 * - A verified finding keeps that number, rounded to two decimals. An unverified one gets it times the multiplier,
 *   rounded to a whole number, and 0 when its impact is `cosmetic`. A refuted one gets 0.
 *
 * The action:
 *
 * - A verified finding gets a line comment from the `inline` threshold on, a place in the summary from the `summary`
 *   threshold on, and is stored below that. The origins `pre_existing` and `unknown` cap it at the summary: they move
 *   a finding from a line to the summary and never out of it.
 * - An unverified finding never gets a line comment, and the thresholds do not count for it. One whose impact is
 *   `broken` or heavier and that has an open question goes to the summary, because the question can be answered;
 *   every other one is stored.
 * - A refuted finding is stored. Nothing is ever removed from the result.
 *
 * The priority follows the impact and the trigger alone: P0 for `security_vuln`, `data_loss` and `broken_core` with a
 * normal trigger; P1 for `broken_core` with another trigger and `broken` with a normal one; P2 for `broken` with
 * another trigger and for `degraded` and `security_hardening` with a normal one; P3 for the rest. A `convention`
 * finding that counts as verified is at least P2.
 */
@Service("kerpeten:scorer")
export class Scorer {
  public static readonly MAX_SCORE = 100;

  public static readonly SCORE_SCALE = 100;

  public static readonly CONVENTION: ReviewerFinding["category"] = "convention";

  private static readonly HEAVY: ReadonlySet<Impact> = new Set(["security_vuln", "data_loss", "broken_core", "broken"]);

  private static readonly NO_HARD_FIX_PENALTY: ReadonlySet<Impact> = new Set([
    "security_vuln",
    "data_loss",
    "broken_core",
  ]);

  public rate(facts: JudgeFacts, category: ReviewerFinding["category"], config: ScoringConfig): Scored {
    const counted = countedVerdict(facts);
    const convention = category === Scorer.CONVENTION && counted === "verified";
    const priority = Scorer.priority(facts, convention);

    if (counted === "refuted") return { score: 0, priority, action: "stored" };

    const raw = Scorer.raw(facts, convention, config.scoring);

    if (counted === "unverified") {
      const score = facts.impact === "cosmetic" ? 0 : Math.round(raw * config.scoring.unverified_multiplier);

      return { score, priority, action: Scorer.asked(facts) ? "summary" : "stored" };
    }

    const score = Math.round(raw * Scorer.SCORE_SCALE) / Scorer.SCORE_SCALE;

    return { score, priority, action: Scorer.capped(Scorer.reached(score, config.thresholds), facts) };
  }

  /** The points before the verdict counts: the impact or the convention points, without the penalties, from 0 to 100. */
  private static raw(facts: JudgeFacts, convention: boolean, scoring: ScoringConfig["scoring"]): number {
    const impact = Scorer.points("impact", scoring.impact, facts.impact);
    const base = convention ? Math.max(impact, scoring.convention) : impact;

    const trigger = Scorer.points(
      "trigger",
      { normal: 0, "n/a": 0, unusual: scoring.trigger_penalty.unusual, unknown: scoring.trigger_penalty.unknown },
      facts.trigger,
    );

    const hard =
      facts.fix_effort === "hard" && !Scorer.NO_HARD_FIX_PENALTY.has(facts.impact) ? scoring.hard_fix_penalty : 0;

    return Math.min(Scorer.MAX_SCORE, Math.max(0, base - trigger - hard));
  }

  /** Whether an unverified finding earns its place in the summary: a heavy impact and a question that can be answered. */
  private static asked(facts: JudgeFacts): boolean {
    return Scorer.HEAVY.has(facts.impact) && facts.open_question !== undefined && facts.open_question.trim() !== "";
  }

  private static reached(score: number, thresholds: ScoringConfig["thresholds"]): ScoredAction {
    if (score >= thresholds.inline) return "inline";

    if (score >= thresholds.summary) return "summary";

    return "stored";
  }

  private static capped(action: ScoredAction, facts: JudgeFacts): ScoredAction {
    return action === "inline" && facts.origin !== "introduced" ? "summary" : action;
  }

  private static priority(facts: JudgeFacts, convention: boolean): Priority {
    const derived = Scorer.derived(facts);

    return convention && derived === "P3" ? "P2" : derived;
  }

  private static derived(facts: JudgeFacts): Priority {
    const normal = facts.trigger === "normal";

    switch (facts.impact) {
      case "security_vuln":
      case "data_loss":
        return "P0";
      case "broken_core":
        return normal ? "P0" : "P1";
      case "broken":
        return normal ? "P1" : "P2";
      case "security_hardening":
      case "degraded":
        return normal ? "P2" : "P3";
      case "cosmetic":
        return "P3";
      default:
        throw new RangeError(`unknown impact label: ${String(facts.impact)}`);
    }
  }

  private static points(field: string, table: PointTable, label: unknown): number {
    if (typeof label !== "string" || !Object.hasOwn(table, label))
      throw new RangeError(`unknown ${field} label: ${String(label)}`);

    return table[label] as number;
  }
}
