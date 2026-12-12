import { Inject, Service } from "@asenajs/ioc";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { deadlines } from "../../../harnesses/harnesses-utils.ts";
import { FindingConsolidator } from "../../../harnesses/review/FindingConsolidator.ts";
import { ReplayCandidates } from "../../../harnesses/review/ReplayCandidates.ts";
import type { ConsolidateStepNeeds } from "../types/review-workflow.ts";

@Service()
export class ConsolidateStep {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(FindingConsolidator)
  private readonly consolidator!: FindingConsolidator;

  @Inject(ReplayCandidates)
  private readonly replay!: ReplayCandidates;

  public async execute(state: ConsolidateStepNeeds) {
    const { change, candidates, config, judgeClient, log, plan } = state;

    if (this.replay.on) return { consolidated: { candidates, usage: [], merged: 0 } };

    const { stepDeadline } = deadlines(this.now(), config.limits.max_judge_duration_minutes);

    const consolidated = await this.consolidator.consolidate(
      {
        title: change.title,
        description: change.description,
        candidates,
        commentLanguage: config.comment_language,
      },
      {
        llm: judgeClient,
        deadlineMs: stepDeadline,
        now: this.now,
        log,
        ...(plan === undefined ? {} : { stop: () => plan.adapter.failure }),
      },
    );

    return { consolidated };
  }
}
