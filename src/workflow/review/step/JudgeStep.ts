import { Inject, Service } from "@asenajs/ioc";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { Telemetry } from "../../../capability/telemetry/Telemetry.ts";
import { JudgePool } from "../../../harnesses/judge/JudgePool.ts";
import type { ChangeInput, ReviewerStage } from "../../../harnesses/review/types/review.ts";
import type { JudgeStepNeeds } from "../types/review-workflow.ts";

/** With no kept finding `judged` is undefined. */
@Service()
export class JudgeStep {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(JudgePool)
  private readonly judges!: JudgePool;

  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

  public async execute(state: JudgeStepNeeds) {
    const { config, judgeClient, log, consolidated, change, plan, review, judgeWindow, mcpTools } = state;
    const { candidates } = consolidated;

    if (candidates.kept.length === 0) return { judged: undefined };

    const judgeDeadline = this.now() + config.limits.max_judge_duration_minutes * 60_000;

    const judged = await this.telemetry.span("review.judge", { "kerpeten.finding.count": candidates.kept.length }, () =>
      this.judges.judge(
        {
          findings: candidates.kept.map(({ fingerprint: _, ...finding }) => finding),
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
          contextWindow: judgeWindow,
          ...(mcpTools.length === 0 ? {} : { tools: mcpTools }),
        },
      ),
    );

    return { judged, judgeDeadline };
  }

  private input(review: ReviewerStage, part: number): ChangeInput {
    const input = review.inputs[part - 1];

    if (input === undefined)
      throw new Error(`a finding comes from part ${part}, which the reviewer flow step did not run`);

    return input;
  }
}
