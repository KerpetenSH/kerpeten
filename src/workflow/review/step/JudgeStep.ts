import { Inject, Service } from "@asenajs/ioc";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { JudgePool } from "../../../harnesses/judge/JudgePool.ts";
import type { ChangeInput, ReviewerStage } from "../../../harnesses/review/types/review.ts";
import { astraSettings } from "../review-utils.ts";
import type { JudgeStepNeeds } from "../types/review-workflow.ts";

/** With no kept finding `judged` is undefined. */
@Service()
export class JudgeStep {
  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(JudgePool)
  private readonly judges!: JudgePool;

  public async execute(state: JudgeStepNeeds) {
    const { config, judgeClient, log, consolidated, change, plan, review, judgeWindow } = state;
    const { candidates } = consolidated;

    if (candidates.kept.length === 0) return { judged: undefined };

    const variant = this.env.KERPETEN_ASTRA_JUDGE ?? astraSettings(this.env.KERPETEN_ASTRA_REVIEW).judge;
    const experimental = variant === "v16" || variant === "v17" || variant === "v18" || variant === "v19";
    const compact = variant === "1" || experimental;
    const promptVersion = experimental ? variant : change.judgePromptVersion;

    if (compact) log.info("astra compact judge", { findings: candidates.kept.length, prompt: promptVersion });

    const judged = await this.judges.judge(
      {
        findings: candidates.kept,
        ...(compact ? { compact } : {}),
        changes: candidates.parts.map((part) => this.input(review, part)),
        commentLanguage: config.comment_language,
        promptVersion,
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
