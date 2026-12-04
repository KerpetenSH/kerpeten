import { Inject } from "@asenajs/ioc";
import { type After, FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { JudgePool } from "../../../harnesses/judge/JudgePool.ts";
import type { CandidateStep } from "./CandidateStep.ts";

/**
 * Judges every kept finding in the judge pool; with no kept finding no judge runs and `judged` is undefined. Each
 * judge gets the list of the run's skills, so it can read the skill line a finding cites. Once the ChatGPT plan
 * stopped, no further judge call starts.
 */
@FlowStep({
  name: "judge",
  description:
    "Has the judge model check every kept finding and mark the facts it found; with no kept finding no judge runs.",
})
export class JudgeStep extends FlowStepBase {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(JudgePool)
  private readonly judges!: JudgePool;

  public async execute(state: After<typeof CandidateStep>) {
    const { config, judgeClient, log, candidates, change, plan, skillList } = state;

    if (candidates.kept.length === 0) return { judged: undefined };

    const judged = await this.judges.judge(
      {
        findings: candidates.kept,
        patch: change.patch,
        skills: skillList,
        ...(change.extraContext === undefined ? {} : { extraContext: change.extraContext }),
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
      },
    );

    return { judged };
  }
}
