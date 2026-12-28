import { Inject, Service } from "@asenajs/ioc";
import { RunScope } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { Telemetry } from "../../../capability/telemetry/Telemetry.ts";
import { JudgePool } from "../../../harnesses/judge/JudgePool.ts";
import type { ExtraJudgeOutput, JudgeError, JudgeOutcome } from "../../../harnesses/judge/types/judge.ts";
import { Prompts } from "../../../harnesses/Prompts.ts";
import type { JudgedExtraFinding } from "../../../harnesses/review/types/extra-review.ts";
import type { CandidateFinding } from "../../../harnesses/review/types/review.ts";
import type { JudgedExtraReview } from "../../../layer/comment/types/comment.ts";
import { errorMessage } from "../../../text/text-utils.ts";
import { extraReviewReport, judgeStepOptions, partInput } from "../review-utils.ts";
import type { ExtraJudgeStepNeeds, ExtraJudgeUse } from "../types/review-workflow.ts";

/** One judge turn for the findings of all extra reviews. When it fails, they stay unjudged and the review goes on. */
@Service()
export class ExtraJudgeStep {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(Prompts)
  private readonly prompts!: Prompts;

  @Inject(JudgePool)
  private readonly judges!: JudgePool;

  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

  public async execute(state: ExtraJudgeStepNeeds) {
    const { config, extraClients, extraRuns, judgeWindow, log, mcpTools, plan } = state;

    if (extraClients === undefined) throw new Error("the extra reviews got no model");

    const asked = extraRuns.flatMap(({ review, stage, candidates }) =>
      stage === undefined || candidates === undefined
        ? []
        : candidates.kept.map((finding, index) => ({
            finding,
            review,
            change: partInput(stage, candidates.parts[index] as number),
          })),
    );

    let outcomes: readonly JudgeOutcome<ExtraJudgeOutput>[] = [];
    let extraJudged: ExtraJudgeUse | undefined;

    if (asked.length > 0) {
      try {
        const judged = await this.telemetry.span(
          "review.extra_judge",
          {
            "kerpeten.extra_review.names": [...new Set(asked.map(({ review }) => review.name))],
            "kerpeten.finding.count": asked.length,
          },
          () =>
            this.judges.judgeExtra(
              {
                findings: asked.map(({ finding: { fingerprint: _, ...finding } }) => finding),
                changes: asked.map(({ change }) => change),
                extraReviews: asked.map(({ review }) => review),
                commentLanguage: config.comment_language,
                promptVersion: this.prompts.extra.judge,
              },
              judgeStepOptions({
                config,
                log,
                judgeWindow,
                mcpTools,
                llm: extraClients.judge,
                now: this.now,
                ...(plan === undefined ? {} : { stop: () => plan.extraAdapter.failure }),
              }),
            ),
        );

        outcomes = judged.outcomes;
        extraJudged = judged;
      } catch (error) {
        RunScope.find()?.throwFailure();

        const judgeError: JudgeError = { reason: "harness_error", message: errorMessage(error) };

        log.warn("judge of the extra reviews failed", { error: judgeError.message });

        outcomes = asked.map(() => ({ judgeError }));
      }
    }

    let next = 0;

    const judgedExtras = extraRuns.map((run): JudgedExtraReview => {
      const kept = run.candidates?.kept ?? [];
      const own = outcomes.slice(next, next + kept.length);
      const missed = own.find((outcome) => "judgeError" in outcome);
      const flag = { extra_review: run.review.name };

      next += kept.length;

      return {
        report: extraReviewReport(run, missed?.judgeError),
        findings: kept.map((finding, index) => this.judged(finding, flag, own[index])),
        known: (run.known ?? []).map((finding) => ({ ...finding, ...flag })),
      };
    });

    return { judgedExtras, extraJudged };
  }

  private judged(
    finding: CandidateFinding,
    flag: Pick<JudgedExtraFinding, "extra_review">,
    outcome: JudgeOutcome<ExtraJudgeOutput> | undefined,
  ): JudgedExtraFinding {
    if (outcome === undefined) throw new Error("a finding of an extra review has no outcome of the judge");

    if ("judgeError" in outcome) {
      const { reason, message } = outcome.judgeError;

      return { ...finding, ...flag, judge_error: `${reason}: ${message}`, action: "stored" };
    }

    const { verdict, rationale } = outcome.labels;

    return verdict === "valid"
      ? { ...finding, ...flag, verdict, rationale, action: "inline" }
      : { ...finding, ...flag, verdict, rationale, action: "stored" };
  }
}
