import { Inject, Service } from "@asenajs/ioc";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { PublicationAudit } from "../../../harnesses/judge/PublicationAudit.ts";
import type { JudgeOutcome } from "../../../harnesses/judge/types/judge.ts";
import type { JudgedFinding, ReviewerFinding } from "../../../harnesses/review/types/review.ts";
import { Scorer } from "../../../layer/scoring/Scorer.ts";
import { countedVerdict } from "../../../layer/scoring/scoring-utils.ts";
import type { CountedVerdict, FactSentences, JudgeFacts, ScoringConfig } from "../../../layer/scoring/types/scoring.ts";
import type { ScoreStepNeeds } from "../types/review-workflow.ts";

@Service()
export class ScoreStep {
  @Inject(Scorer)
  private readonly scorer!: Scorer;

  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(PublicationAudit)
  private readonly audit!: PublicationAudit;

  public async execute(state: ScoreStepNeeds) {
    const { consolidated, judged, config } = state;

    const findings = consolidated.candidates.kept.map((finding, index) =>
      this.scored(finding, judged?.outcomes[index], config),
    );

    const { review, change, reviewerClient, log, plan } = state;

    if (judged === undefined || findings.every((finding) => finding.action === "stored")) return { findings };

    if (
      !review.completed ||
      review.partialReason ||
      review.notReviewed.length ||
      judged?.partialReason ||
      plan?.adapter.failure !== undefined ||
      findings.some((finding) => "judge_error" in finding)
    ) {
      log.warn("publication audit skipped: incomplete review");

      return { findings };
    }

    const remaining =
      state.judgeDeadline === undefined
        ? config.limits.max_judge_duration_minutes * 60_000
        : state.judgeDeadline - this.now();

    if (remaining <= 0) {
      log.warn("publication audit skipped: judge deadline reached");

      return { findings };
    }

    const context =
      change.mergeRequest === undefined && change.extraContext?.trim()
        ? change.extraContext.trim().replace(/\r\n?/g, "\n")
        : [change.title, change.description, change.extraContext].filter(Boolean).join("\n\n").trim();

    return this.audit.audit({
      findings,
      change: context,
      llm: reviewerClient,
      log,
      timeoutMs: remaining,
      outcomes: judged.outcomes,
    });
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
    const question = this.given(outcome.labels.open_question);
    const condition = this.given(outcome.labels.trigger_condition);
    const before = this.given(outcome.labels.origin_evidence);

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

    return {
      ...finding,
      ...facts,
      ...this.counted(facts),
      ...sentences,
      rationale,
      ...this.scorer.rate(facts, finding.category, config),
    };
  }

  private counted(facts: JudgeFacts): CountedVerdict {
    const verdict = countedVerdict(facts);

    return verdict === facts.verdict ? { verdict } : { verdict, judge_verdict: facts.verdict };
  }

  private given(sentence: string | null | undefined): string | undefined {
    return sentence ?? undefined;
  }
}
