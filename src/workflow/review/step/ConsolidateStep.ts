import { Inject } from "@asenajs/ioc";
import { type After, FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { deadlines } from "../../../harnesses/harnesses-utils.ts";
import { FindingConsolidator } from "../../../harnesses/review/FindingConsolidator.ts";
import type { CandidateStep } from "./CandidateStep.ts";

@FlowStep({
  name: "consolidate",
  description:
    "Merges kept candidate findings that share the exact same root cause and fix in one tool-free call before the judge checks them, skipping the call when fewer than two findings remain.",
})
export class ConsolidateStep extends FlowStepBase {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(FindingConsolidator)
  private readonly consolidator!: FindingConsolidator;

  public async execute(state: After<typeof CandidateStep>) {
    const { change, candidates, config, judgeClient, log, plan } = state;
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
