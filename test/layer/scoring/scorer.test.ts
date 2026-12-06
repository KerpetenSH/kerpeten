import { describe, expect, test } from "bun:test";
import { ConfigLoader } from "../../../src/capability/config/ConfigLoader.ts";
import { scoringConfigSchema } from "../../../src/capability/config/schemas/config-schema.ts";
import type { KerpetenConfig } from "../../../src/capability/config/types/config.ts";
import type { ReviewerFinding } from "../../../src/harnesses/review/types/review.ts";
import { FactLabels } from "../../../src/layer/scoring/FactLabels.ts";
import { Scorer } from "../../../src/layer/scoring/Scorer.ts";
import { countedVerdict } from "../../../src/layer/scoring/scoring-utils.ts";
import type {
  FixEffort,
  Impact,
  JudgeFacts,
  Priority,
  ScoredAction,
  ScoringConfig,
  Trigger,
  Verdict,
} from "../../../src/layer/scoring/types/scoring.ts";
import { issueMessages } from "../../../src/validation/validation-utils.ts";
import { component } from "../../harnesses/harnesses-utils.ts";

const scorer = await component(Scorer, [Scorer]);

const QUESTION = "Can the caller pass an empty list?";

const HEAVY: readonly Impact[] = ["security_vuln", "data_loss", "broken_core", "broken"];

const CATEGORIES: readonly ReviewerFinding["category"][] = ["bug", "security", "performance", "convention"];

function config(extra = ""): KerpetenConfig {
  const parsed = new ConfigLoader().parse(
    `models:\n  reviewer: { provider: anthropic, model: m }\n  judge: { provider: anthropic, model: m }\n${extra}`,
  );

  if (!parsed.ok) throw new Error(parsed.errors.join("\n"));

  return parsed.config;
}

function problems(config: ScoringConfig): string {
  const data = { scoring: config.scoring, thresholds: config.thresholds };
  const parsed = scoringConfigSchema.safeParse(data);

  return parsed.success ? "" : issueMessages(parsed.error.issues, data).join("; ");
}

function facts(
  impact: Impact,
  trigger: Trigger,
  fix_effort: FixEffort,
  verdict: Verdict,
  fields: Partial<JudgeFacts> = {},
): JudgeFacts {
  return { verdict, impact, trigger, fix_effort, origin: "introduced", ...fields };
}

function cells(
  impacts: readonly Impact[],
  trigger: Trigger,
  fixEfforts: readonly FixEffort[],
  priority: Priority,
  verified: readonly [number, ScoredAction] | undefined,
  unverified: number,
) {
  return impacts.flatMap((impact) =>
    fixEfforts.map((fix_effort) => ({ impact, trigger, fix_effort, priority, verified, unverified })),
  );
}

const TOP: readonly Impact[] = ["security_vuln", "data_loss"];

const LIGHT: readonly Impact[] = ["degraded", "security_hardening"];

const BOTH: readonly FixEffort[] = ["easy", "hard"];

const TABLE = [
  ...cells(TOP, "normal", BOTH, "P0", [100, "inline"], 50),
  ...cells(TOP, "unusual", BOTH, "P1", [80, "inline"], 40),
  ...cells(TOP, "extreme", BOTH, "P2", [50, "summary"], 25),
  ...cells(TOP, "unknown", BOTH, "P1", undefined, 48),
  ...cells(["broken_core"], "normal", BOTH, "P0", [90, "inline"], 45),
  ...cells(["broken_core"], "unusual", BOTH, "P1", [70, "inline"], 35),
  ...cells(["broken_core"], "extreme", BOTH, "P2", [40, "summary"], 20),
  ...cells(["broken_core"], "unknown", BOTH, "P1", undefined, 43),
  ...cells(["broken"], "normal", ["easy"], "P1", [75, "inline"], 38),
  ...cells(["broken"], "normal", ["hard"], "P1", [65, "inline"], 33),
  ...cells(["broken"], "unusual", ["easy"], "P2", [55, "summary"], 28),
  ...cells(["broken"], "unusual", ["hard"], "P2", [45, "summary"], 23),
  ...cells(["broken"], "extreme", ["easy"], "P3", [25, "stored"], 13),
  ...cells(["broken"], "extreme", ["hard"], "P3", [15, "stored"], 8),
  ...cells(["broken"], "unknown", ["easy"], "P2", undefined, 35),
  ...cells(["broken"], "unknown", ["hard"], "P2", undefined, 30),
  ...cells(LIGHT, "normal", ["easy"], "P2", [45, "summary"], 23),
  ...cells(LIGHT, "normal", ["hard"], "P2", [35, "summary"], 18),
  ...cells(LIGHT, "unusual", ["easy"], "P3", [25, "stored"], 13),
  ...cells(LIGHT, "unusual", ["hard"], "P3", [15, "stored"], 8),
  ...cells(LIGHT, "extreme", BOTH, "P3", [0, "stored"], 0),
  ...cells(LIGHT, "unknown", ["easy"], "P3", undefined, 20),
  ...cells(LIGHT, "unknown", ["hard"], "P3", undefined, 15),
  ...cells(["cosmetic"], "n/a", ["n/a"], "P3", [15, "stored"], 0),
];

function everyFacts(verdicts: readonly Verdict[]): JudgeFacts[] {
  const all: JudgeFacts[] = [];

  for (const cell of TABLE) {
    for (const verdict of verdicts) {
      for (const origin of FactLabels.ORIGINS) {
        all.push(facts(cell.impact, cell.trigger, cell.fix_effort, verdict, { origin }));
        all.push(facts(cell.impact, cell.trigger, cell.fix_effort, verdict, { origin, open_question: QUESTION }));
      }
    }
  }

  return all;
}

describe("scorer with the default config: the approved table", () => {
  const defaults = config();

  test("the table has a cell for every pair of impact and trigger the schema lets through, for each fix effort", () => {
    const pairs = new Set(TABLE.map((cell) => `${cell.impact} ${cell.trigger} ${cell.fix_effort}`));

    expect(pairs.size).toBe(TABLE.length);
    expect(TABLE.length).toBe(6 * 4 * 2 + 1);
    expect([...new Set(TABLE.map((cell) => cell.impact))].sort()).toEqual([...FactLabels.IMPACTS].sort());
  });

  test("a verified finding gets the score, the priority and the action of its cell", () => {
    for (const cell of TABLE) {
      if (cell.verified === undefined) continue;

      const [score, action] = cell.verified;
      const given = facts(cell.impact, cell.trigger, cell.fix_effort, "verified");

      expect({ ...given, ...scorer.rate(given, "bug", defaults) }).toEqual({
        ...given,
        score,
        priority: cell.priority,
        action,
      });
    }
  });

  test("an unverified finding gets the unverified score of its cell: half of the points, rounded to a whole number", () => {
    for (const cell of TABLE) {
      const given = facts(cell.impact, cell.trigger, cell.fix_effort, "unverified");
      const rated = scorer.rate(given, "bug", defaults);

      expect({ ...given, score: rated.score, priority: rated.priority }).toEqual({
        ...given,
        score: cell.unverified,
        priority: cell.priority,
      });

      if (cell.verified !== undefined && cell.impact !== "cosmetic") {
        expect(rated.score).toBe(Math.round(cell.verified[0] * 0.5));
      }
    }
  });

  test("an unverified finding of impact broken or heavier goes to the summary with an open question unless trigger is extreme", () => {
    for (const cell of TABLE) {
      const without = facts(cell.impact, cell.trigger, cell.fix_effort, "unverified");
      const asked = { ...without, open_question: QUESTION };
      const promoted = HEAVY.includes(cell.impact) && cell.trigger !== "extreme";

      expect({ ...without, action: scorer.rate(without, "bug", defaults).action }).toEqual({
        ...without,
        action: "stored",
      });

      expect({ ...asked, action: scorer.rate(asked, "bug", defaults).action }).toEqual({
        ...asked,
        action: promoted ? "summary" : "stored",
      });

      expect(scorer.rate(asked, "bug", defaults).score).toBe(cell.unverified);
    }
  });

  test("a question of nothing but spaces is no question", () => {
    const blank = facts("broken", "normal", "easy", "unverified", { open_question: "  \n" });

    expect(scorer.rate(blank, "bug", defaults)).toEqual({ score: 38, priority: "P1", action: "stored" });
  });

  test("a trigger unknown makes a verified finding count as unverified", () => {
    for (const cell of TABLE.filter((entry) => entry.trigger === "unknown")) {
      const verified = facts(cell.impact, cell.trigger, cell.fix_effort, "verified");
      const asked = { ...verified, open_question: QUESTION };

      expect({ ...verified, ...scorer.rate(verified, "bug", defaults) }).toEqual({
        ...verified,
        score: cell.unverified,
        priority: cell.priority,
        action: "stored",
      });

      expect(scorer.rate(asked, "bug", defaults)).toEqual(
        scorer.rate({ ...asked, verdict: "unverified" }, "bug", defaults),
      );

      expect(scorer.rate(asked, "bug", defaults).action).toBe(HEAVY.includes(cell.impact) ? "summary" : "stored");
    }

    expect(countedVerdict({ verdict: "verified", trigger: "unknown" })).toBe("unverified");
    expect(countedVerdict({ verdict: "verified", trigger: "unusual" })).toBe("verified");
    expect(countedVerdict({ verdict: "refuted", trigger: "unknown" })).toBe("refuted");
  });

  test("a cosmetic finding that is unverified scores 0 and is stored, with a question too", () => {
    const cosmetic = facts("cosmetic", "n/a", "n/a", "unverified", { open_question: QUESTION });

    expect(scorer.rate(cosmetic, "bug", defaults)).toEqual({ score: 0, priority: "P3", action: "stored" });
  });

  test("a refuted finding scores 0 and is stored, whatever its other labels say", () => {
    for (const given of everyFacts(["refuted"])) {
      for (const category of CATEGORIES) {
        const rated = scorer.rate(given, category, defaults);

        expect({ ...given, category, score: rated.score, action: rated.action }).toEqual({
          ...given,
          category,
          score: 0,
          action: "stored",
        });
      }
    }

    expect(scorer.rate(facts("data_loss", "normal", "easy", "refuted"), "bug", defaults).priority).toBe("P0");
  });

  test("gives the same result for the same facts and config", () => {
    for (const given of everyFacts(FactLabels.VERDICTS)) {
      const first = scorer.rate(given, "bug", defaults);

      expect(scorer.rate(given, "bug", defaults)).toEqual(first);
      expect(scorer.rate({ ...given }, "bug", config())).toEqual(first);
    }
  });
});

describe("scorer: the origin of a finding", () => {
  const defaults = config();

  test("worsened, pre_existing, and unknown never get inline, and origin penalties reduce score cleanly", () => {
    for (const given of everyFacts(FactLabels.VERDICTS)) {
      const introduced = scorer.rate({ ...given, origin: "introduced" }, "bug", defaults);
      const rated = scorer.rate(given, "bug", defaults);

      if (given.origin !== "introduced") expect(rated.action).not.toBe("inline");

      expect(rated.priority).toBe(introduced.priority);
      expect(rated.score).toBeLessThanOrEqual(introduced.score);
    }
  });

  test("a verified data loss applies origin penalties and caps to summary", () => {
    const worsened = facts("data_loss", "normal", "easy", "verified", { origin: "worsened" });
    const before = facts("data_loss", "normal", "easy", "verified", { origin: "pre_existing" });

    expect(scorer.rate(worsened, "bug", defaults)).toEqual({ score: 90, priority: "P0", action: "summary" });
    expect(scorer.rate(before, "bug", defaults)).toEqual({ score: 80, priority: "P0", action: "summary" });

    expect(scorer.rate({ ...before, origin: "unknown" }, "bug", defaults)).toEqual({
      score: 100,
      priority: "P0",
      action: "summary",
    });
  });

  test("verified degraded remains in summary when introduced and drops when pre_existing", () => {
    const listed = facts("degraded", "normal", "easy", "verified", { origin: "pre_existing" });
    const worsened = facts("degraded", "normal", "easy", "verified", { origin: "worsened" });
    const asked = facts("broken", "unusual", "hard", "unverified", { origin: "unknown", open_question: QUESTION });

    expect(scorer.rate(worsened, "bug", defaults)).toEqual({ score: 35, priority: "P2", action: "summary" });
    expect(scorer.rate(listed, "bug", defaults)).toEqual({ score: 25, priority: "P2", action: "stored" });
    expect(scorer.rate(asked, "bug", defaults)).toEqual({ score: 23, priority: "P2", action: "summary" });
  });
});

describe("scorer: a convention finding", () => {
  const defaults = config();

  test("a verified one starts from the convention points when its impact has fewer, and is at least P2", () => {
    const cosmetic = facts("cosmetic", "n/a", "n/a", "verified");

    expect(scorer.rate(cosmetic, "convention", defaults)).toEqual({ score: 45, priority: "P2", action: "summary" });
    expect(scorer.rate(cosmetic, "bug", defaults)).toEqual({ score: 15, priority: "P3", action: "stored" });
  });

  test("a verified one whose impact has more points keeps them, with its penalties and its priority", () => {
    expect(scorer.rate(facts("broken", "normal", "hard", "verified"), "convention", defaults)).toEqual({
      score: 65,
      priority: "P1",
      action: "inline",
    });

    expect(scorer.rate(facts("degraded", "unusual", "hard", "verified"), "convention", defaults)).toEqual({
      score: 15,
      priority: "P2",
      action: "stored",
    });
  });

  test("one that is not verified gets nothing from its category", () => {
    for (const given of everyFacts(["unverified", "refuted"])) {
      expect({ ...given, ...scorer.rate(given, "convention", defaults) }).toEqual({
        ...given,
        ...scorer.rate(given, "bug", defaults),
      });
    }

    const unknown = facts("degraded", "unknown", "easy", "verified");

    expect(scorer.rate(unknown, "convention", defaults)).toEqual({ score: 20, priority: "P3", action: "stored" });
  });

  test("the convention points come from the config", () => {
    const given = config("scoring: { convention: 60 }");

    expect(scorer.rate(facts("cosmetic", "n/a", "n/a", "verified"), "convention", given)).toEqual({
      score: 60,
      priority: "P2",
      action: "inline",
    });

    expect(scorer.rate(facts("degraded", "normal", "hard", "verified"), "convention", given)).toEqual({
      score: 50,
      priority: "P2",
      action: "summary",
    });
  });
});

describe("scorer: what holds for every combination", () => {
  const open = config("thresholds: { inline: 0, summary: 0 }");

  test("no unverified finding gets a line comment, with the default thresholds and with thresholds of 0", () => {
    for (const given of everyFacts(["unverified", "verified"])) {
      if (countedVerdict(given) !== "unverified") continue;

      for (const category of CATEGORIES) {
        for (const used of [config(), open]) {
          expect({ ...given, category, inline: scorer.rate(given, category, used).action === "inline" }).toEqual({
            ...given,
            category,
            inline: false,
          });
        }
      }
    }
  });

  test("an introduced verified finding of impact broken or heavier under normal or unusual trigger never scores below a cosmetic one", () => {
    const defaults = config();

    const verified = everyFacts(["verified"]).filter(
      (given) => countedVerdict(given) === "verified" && given.origin === "introduced" && given.trigger !== "extreme",
    );

    const scores = { heavy: [] as number[], cosmetic: [] as number[] };

    for (const given of verified) {
      for (const category of CATEGORIES) {
        const { score } = scorer.rate(given, category, defaults);

        if (HEAVY.includes(given.impact)) scores.heavy.push(score);
        if (given.impact === "cosmetic") scores.cosmetic.push(score);
      }
    }

    expect(scores.heavy.length).toBe(4 * 2 * 2 * 2 * CATEGORIES.length);
    expect(scores.cosmetic.length).toBe(2 * CATEGORIES.length);
    expect(Math.min(...scores.heavy)).toBe(45);
    expect(Math.max(...scores.cosmetic)).toBe(45);
    expect(Math.min(...scores.heavy)).toBeGreaterThanOrEqual(Math.max(...scores.cosmetic));
  });

  test("every score is a whole number from 0 to 100 with the default config", () => {
    const defaults = config();

    for (const given of everyFacts(FactLabels.VERDICTS)) {
      for (const category of CATEGORIES) {
        const { score } = scorer.rate(given, category, defaults);

        expect(Number.isInteger(score) && score >= 0 && score <= Scorer.MAX_SCORE).toBe(true);
      }
    }
  });
});

describe("scorer: points and thresholds from the config", () => {
  test("a score equal to a threshold reaches it", () => {
    const given = config("thresholds: { inline: 55, summary: 15 }");

    expect(scorer.rate(facts("broken", "unusual", "easy", "verified"), "bug", given)).toEqual({
      score: 55,
      priority: "P2",
      action: "inline",
    });

    expect(scorer.rate(facts("cosmetic", "n/a", "n/a", "verified"), "bug", given)).toEqual({
      score: 15,
      priority: "P3",
      action: "summary",
    });
  });

  test("a score just below a threshold falls to the next action", () => {
    const given = config("thresholds: { inline: 55.5, summary: 15.5 }");

    expect(scorer.rate(facts("broken", "unusual", "easy", "verified"), "bug", given).action).toBe("summary");
    expect(scorer.rate(facts("cosmetic", "n/a", "n/a", "verified"), "bug", given).action).toBe("stored");
  });

  test("the default summary threshold is 30: a verified 35 reaches it and a verified 25 does not", () => {
    const defaults = config();

    expect(defaults.thresholds).toEqual({ inline: 60, summary: 30 });
    expect(scorer.rate(facts("degraded", "normal", "hard", "verified"), "bug", defaults).action).toBe("summary");
    expect(scorer.rate(facts("degraded", "unusual", "easy", "verified"), "bug", defaults).action).toBe("stored");
  });

  test("the impact points, both trigger penalties, the hard fix penalty and the multiplier come from the config", () => {
    const given = config(
      "scoring:\n  impact: { broken: 80, security_vuln: 96 }\n  trigger_penalty: { unusual: 30, unknown: 10 }\n  hard_fix_penalty: 5\n  unverified_multiplier: 0.4\n",
    );

    expect(scorer.rate(facts("broken", "unusual", "hard", "verified"), "bug", given)).toEqual({
      score: 45,
      priority: "P2",
      action: "summary",
    });

    expect(scorer.rate(facts("broken", "unusual", "hard", "unverified"), "bug", given).score).toBe(18);
    expect(scorer.rate(facts("broken", "unknown", "easy", "verified"), "bug", given).score).toBe(28);
    expect(scorer.rate(facts("security_vuln", "normal", "hard", "verified"), "bug", given).score).toBe(96);
    expect(scorer.rate(facts("broken_core", "normal", "hard", "verified"), "bug", given).score).toBe(90);
  });

  test("the thresholds do not count for an unverified finding", () => {
    const low = config("thresholds: { inline: 10, summary: 10 }");
    const high = config("thresholds: { inline: 100, summary: 100 }");
    const asked = facts("broken", "normal", "easy", "unverified", { open_question: QUESTION });
    const light = facts("degraded", "normal", "easy", "unverified", { open_question: QUESTION });

    expect(scorer.rate(asked, "bug", low).action).toBe("summary");
    expect(scorer.rate(asked, "bug", high).action).toBe("summary");
    expect(scorer.rate(light, "bug", low)).toEqual({ score: 23, priority: "P2", action: "stored" });
  });

  test("thresholds of 0 give every verified finding a line comment and leave a refuted one stored", () => {
    const given = config("scoring: { impact: { cosmetic: 0 } }\nthresholds: { inline: 0, summary: 0 }");

    expect(scorer.rate(facts("cosmetic", "n/a", "n/a", "verified"), "bug", given)).toEqual({
      score: 0,
      priority: "P3",
      action: "inline",
    });

    expect(scorer.rate(facts("cosmetic", "n/a", "n/a", "refuted"), "bug", given).action).toBe("stored");
  });

  test("an inline threshold of 100 is still reachable", () => {
    const given = config("thresholds: { inline: 100, summary: 100 }");

    expect(scorer.rate(facts("broken_core", "normal", "easy", "verified"), "bug", given)).toEqual({
      score: 90,
      priority: "P0",
      action: "stored",
    });

    expect(scorer.rate(facts("security_vuln", "normal", "easy", "verified"), "bug", given).action).toBe("inline");
  });

  test("penalties above the points of an impact leave the score at 0", () => {
    const given = config("scoring: { impact: { degraded: 10 }, trigger_penalty: { unusual: 100 } }");

    expect(scorer.rate(facts("degraded", "unusual", "hard", "verified"), "bug", given)).toEqual({
      score: 0,
      priority: "P3",
      action: "stored",
    });

    expect(scorer.rate(facts("data_loss", "unusual", "hard", "verified"), "bug", given).score).toBe(0);
  });

  test("two-decimal points reach an equal two-decimal threshold", () => {
    const given = config(
      "scoring: { impact: { broken: 75.07 }, hard_fix_penalty: 0.29 }\nthresholds: { inline: 74.78, summary: 30 }",
    );

    expect(scorer.rate(facts("broken", "normal", "hard", "verified"), "bug", given)).toEqual({
      score: 74.78,
      priority: "P1",
      action: "inline",
    });
  });

  test("near-grid points and thresholds snap to hundredths so an equal score still reaches the threshold", () => {
    const parsed = config(
      "scoring: { impact: { broken: 60.00000000000001 } }\nthresholds: { inline: 60.00000000000001, summary: 30.000000000000004 }",
    );

    expect(parsed.scoring.impact.broken).toBe(60);
    expect(parsed.thresholds).toEqual({ inline: 60, summary: 30 });
    expect(scorer.rate(facts("broken", "normal", "easy", "verified"), "bug", parsed).action).toBe("inline");

    const direct = scoringConfigSchema.parse({
      scoring: parsed.scoring,
      thresholds: { inline: 60.00000000000001, summary: 30.000000000000004 },
    });

    expect(scorer.rate(facts("broken", "normal", "easy", "verified"), "bug", direct).action).toBe("inline");
  });
});

describe("scorer limits", () => {
  test("refuses a label it has no points for", () => {
    const given = config();
    const impact = { ...facts("broken", "normal", "easy", "verified"), impact: "minor" } as unknown as JudgeFacts;

    expect(() => scorer.rate(impact, "bug", given)).toThrow("unknown impact label: minor");

    const inherited = { ...facts("broken", "normal", "easy", "verified"), impact: "toString" } as unknown as JudgeFacts;

    expect(() => scorer.rate(inherited, "bug", given)).toThrow("unknown impact label: toString");

    const trigger = {
      ...facts("broken", "normal", "easy", "verified"),
      trigger: "unreachable",
    } as unknown as JudgeFacts;

    expect(() => scorer.rate(trigger, "bug", given)).toThrow("unknown trigger label: unreachable");
  });

  test("the scoring schema refuses a config outside its ranges", () => {
    const base = config();

    expect(problems(base)).toBe("");

    const negative = { ...base, scoring: { ...base.scoring, impact: { ...base.scoring.impact, broken: -1 } } };

    expect(problems(negative)).toContain("/scoring/impact/broken:");

    const boosted = { ...base, scoring: { ...base.scoring, unverified_multiplier: 1.5 } };

    expect(problems(boosted)).toContain("/scoring/unverified_multiplier:");

    const penalty = {
      ...base,
      scoring: { ...base.scoring, trigger_penalty: { unusual: 101, extreme: 50, unknown: 5 } },
    };

    expect(problems(penalty)).toContain("/scoring/trigger_penalty/unusual:");

    const nan = { ...base, thresholds: { ...base.thresholds, inline: Number.NaN } };

    expect(problems(nan)).toContain("/thresholds/inline:");

    const fine = { ...base, scoring: { ...base.scoring, impact: { ...base.scoring.impact, broken: 75.004 } } };

    expect(problems(fine)).toContain("/scoring/impact/broken:");

    const fineInline = { ...base, thresholds: { ...base.thresholds, inline: 60.004 } };

    expect(problems(fineInline)).toContain("/thresholds/inline:");

    const inverted = { ...base, thresholds: { inline: 20, summary: 60 } };

    expect(problems(inverted)).toContain("/thresholds: summary must not be above inline");
  });
});
