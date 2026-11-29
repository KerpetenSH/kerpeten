import { Inject } from "@asenajs/ioc";
import { type After, FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import type { JudgeOutcome } from "../../../harnesses/judge/types/judge.ts";
import type { JudgedFinding, ReviewerFinding } from "../../../harnesses/review/types/review.ts";
import { Scorer } from "../../../layer/scoring/Scorer.ts";
import type { FactSentences, JudgeFacts, ScoringConfig } from "../../../layer/scoring/types/scoring.ts";
import type { JudgeStep } from "./JudgeStep.ts";

/**
 * Gives every kept finding the facts the judge marked and what the scorer derives from them by the scoring config of
 * the run: its score, its priority and its action. A sentence the judge left out or gave as `null` is left out of the
 * finding. A finding the judge did not label keeps its judge error and is stored.
 */
@FlowStep({
  name: "score",
  description:
    "Gives every kept finding the facts the judge marked and derives its score, its priority and the action a posted review would take; a finding the judge did not label is stored with its judge error.",
})
export class ScoreStep extends FlowStepBase {
  @Inject(Scorer)
  private readonly scorer!: Scorer;

  public execute(state: After<typeof JudgeStep>) {
    const { candidates, judged, config } = state;

    const findings = candidates.kept.map((finding, index) => this.scored(finding, judged?.outcomes[index], config));

    return { findings };
  }

  private scored(finding: ReviewerFinding, outcome: JudgeOutcome | undefined, config: ScoringConfig): JudgedFinding {
    if (outcome === undefined)
      return { ...finding, judge_error: "harness_error: the finding was not judged", action: "stored" };

    if ("judgeError" in outcome) {
      return {
        ...finding,
        judge_error: `${outcome.judgeError.reason}: ${outcome.judgeError.message}`,
        action: "stored",
      };
    }

    const { verdict, impact, trigger, fix_effort, origin, rationale } = outcome.labels;
    const question = ScoreStep.given(outcome.labels.open_question);
    const condition = ScoreStep.given(outcome.labels.trigger_condition);
    const before = ScoreStep.given(outcome.labels.origin_evidence);

    const facts: JudgeFacts = {
      verdict,
      impact,
      trigger,
      fix_effort,
      origin,
      ...(question === undefined ? {} : { open_question: question }),
    };

    const sentences: FactSentences = {
      ...(condition === undefined ? {} : { trigger_condition: condition }),
      ...(before === undefined ? {} : { origin_evidence: before }),
    };

    return { ...finding, ...facts, ...sentences, rationale, ...this.scorer.rate(facts, finding.category, config) };
  }

  /** A sentence of the judge's answer as the finding carries it: left out when the answer has none. */
  private static given(sentence: string | null | undefined): string | undefined {
    return sentence ?? undefined;
  }
}
