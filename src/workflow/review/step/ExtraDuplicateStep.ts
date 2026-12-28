import { Inject, Service } from "@asenajs/ioc";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { deadlines } from "../../../harnesses/harnesses-utils.ts";
import { FindingConsolidator } from "../../../harnesses/review/FindingConsolidator.ts";
import { CommentPlanner } from "../../../layer/comment/CommentPlanner.ts";
import type { JudgedExtraReviews } from "../../../layer/comment/types/comment.ts";
import type { ExtraDuplicateStepNeeds } from "../types/review-workflow.ts";

/** Finds the valid extra findings that name the defect of another finding. The normal findings stay as they are. */
@Service()
export class ExtraDuplicateStep {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(FindingConsolidator)
  private readonly consolidator!: FindingConsolidator;

  @Inject(CommentPlanner)
  private readonly planner!: CommentPlanner;

  public async execute(state: ExtraDuplicateStepNeeds) {
    const { change, config, extraClients, findings, judgedExtras, log, plan } = state;

    if (extraClients === undefined) throw new Error("the extra reviews got no model");

    const all = [...findings, ...judgedExtras.flatMap((review) => review.findings)];
    const places = [...all.keys()].filter((place) => all[place]?.action !== "stored");
    const valid = places.some((place) => place >= findings.length);
    const { stepDeadline } = deadlines(this.now(), config.limits.max_judge_duration_minutes);

    const same = await this.consolidator.sameDefects(
      {
        title: change.title,
        description: change.description,
        findings: valid ? places.flatMap((place) => all[place] ?? []) : [],
        commentLanguage: config.comment_language,
      },
      {
        llm: extraClients.judge,
        deadlineMs: stepDeadline,
        now: this.now,
        log,
        ...(plan === undefined ? {} : { stop: () => plan.extraAdapter.failure }),
      },
    );

    const extraReviews: JudgedExtraReviews = {
      reviews: judgedExtras,
      sameDefects: [
        ...same.groups.map((group) => group.map((place) => places[place] as number)),
        ...Map.groupBy(places, (place) => all[place]?.fingerprint).values(),
      ],
    };

    return {
      extraReviews,
      extraFindings: this.planner.extrasWithoutComments(findings, extraReviews),
      duplicateUsage: same.usage,
    };
  }
}
