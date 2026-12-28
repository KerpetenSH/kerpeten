import { Inject, Service } from "@asenajs/ioc";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { Telemetry } from "../../../capability/telemetry/Telemetry.ts";
import { Prompts } from "../../../harnesses/Prompts.ts";
import { ReviewerPool } from "../../../harnesses/review/ReviewerPool.ts";
import type { ExtraReviewerStepNeeds } from "../types/review-workflow.ts";

/** Reviews the parts of the normal review again, in sessions of its own and with the prompt of one extra review. */
@Service()
export class ExtraReviewerStep {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(Prompts)
  private readonly prompts!: Prompts;

  @Inject(ReviewerPool)
  private readonly reviewers!: ReviewerPool;

  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

  public async execute(state: ExtraReviewerStepNeeds) {
    const { item, reviewerCall, extraClients, plan } = state;
    const { request, options } = reviewerCall;
    const { stop: _stop, ...shared } = options;

    if (extraClients === undefined) throw new Error("the extra reviews got no model");

    const log = state.log.child({ extra_review: item.name });
    const start = this.now();

    const stage = await this.telemetry.span(
      "review.extra_reviewer",
      { "kerpeten.extra_review.name": item.name, "kerpeten.part.count": request.groups.length },
      () =>
        this.reviewers.review(
          {
            ...request,
            base: { ...request.base, promptVersion: this.prompts.extra.reviewer, extraReview: item },
          },
          {
            ...shared,
            llm: extraClients.reviewer,
            limits: { ...options.limits, start },
            followUp: false,
            log,
            ...(plan === undefined ? {} : { stop: () => plan.extraAdapter.failure }),
          },
        ),
    );

    log.info("extra review ended", {
      completed: stage.completed,
      parts: stage.parts.length,
      findings: stage.findings.length,
      steps: stage.steps,
      tool_calls: stage.toolCalls,
      compactions: stage.compactions,
      ms: this.now() - start,
      partial: stage.partialReason,
      not_reviewed: stage.notReviewed.length === 0 ? undefined : stage.notReviewed.length,
    });

    return { stage };
  }
}
