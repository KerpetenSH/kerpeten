import { Inject } from "@asenajs/ioc";
import { type After, FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { ContextWindows } from "../../../harnesses/ContextWindows.ts";
import { JudgePool } from "../../../harnesses/judge/JudgePool.ts";
import type { ChangeInput, ReviewerStage } from "../../../harnesses/review/types/review.ts";
import type { CandidateStep } from "./CandidateStep.ts";

/** With no kept finding `judged` is undefined. */
@FlowStep({
  name: "judge",
  description:
    "Has the judge model label every kept finding, with the input about the change that the reviewer of the finding's part got: in one session that gets the findings one after the other, or with max_judge_parallel above 1 each finding in a session of its own; with no kept finding no judge runs.",
})
export class JudgeStep extends FlowStepBase {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(JudgePool)
  private readonly judges!: JudgePool;

  @Inject(ContextWindows)
  private readonly windows!: ContextWindows;

  public async execute(state: After<typeof CandidateStep>) {
    const { config, judgeClient, log, candidates, change, plan, review } = state;

    if (candidates.kept.length === 0) return { judged: undefined };

    const contextWindow = await this.windows.of("judge", config.models.judge, judgeClient, log);

    const judged = await this.judges.judge(
      {
        findings: candidates.kept,
        changes: candidates.parts.map((part) => this.input(review, part)),
        commentLanguage: config.comment_language,
        promptVersion: change.judgePromptVersion,
      },
      {
        llm: judgeClient,
        limits: {
          parallel: config.limits.max_judge_parallel,
          ...(config.limits.max_judge_tool_calls === undefined
            ? {}
            : { maxToolCalls: config.limits.max_judge_tool_calls }),
          durationMinutes: config.limits.max_judge_duration_minutes,
        },
        now: this.now,
        log,
        ...(plan === undefined ? {} : { stop: () => plan.adapter.failure }),
        contextWindow,
      },
    );

    return { judged };
  }

  private input(review: ReviewerStage, part: number): ChangeInput {
    const input = review.inputs[part - 1];

    if (input === undefined)
      throw new Error(`a finding comes from part ${part}, which the reviewer flow step did not run`);

    return input;
  }
}
