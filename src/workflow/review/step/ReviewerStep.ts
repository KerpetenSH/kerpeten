import { Inject, Service } from "@asenajs/ioc";
import { HarnessWiring, type StepContext, Use } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { ContextWindows } from "../../../harnesses/ContextWindows.ts";
import { ReplayCandidates } from "../../../harnesses/review/ReplayCandidates.ts";
import { ReviewerContext } from "../../../harnesses/review/ReviewerContext.ts";
import { ReviewerHarness } from "../../../harnesses/review/ReviewerHarness.ts";
import { ReviewerPool } from "../../../harnesses/review/ReviewerPool.ts";
import { RuleFiles } from "../../../harnesses/review/RuleFiles.ts";
import { ChangeGrouper } from "../../../layer/change/ChangeGrouper.ts";
import { ChangeGroupLimits } from "../../../layer/change/ChangeGroupLimits.ts";
import { SessionDiffLimits } from "../../../layer/change/SessionDiffLimits.ts";
import { astraSettings } from "../review-utils.ts";
import type { ReviewerStepNeeds } from "../types/review-workflow.ts";

/** A `REVIEW.md` longer than the reviewer's input stops the review; it is never cut. */
@Service()
export class ReviewerStep {
  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(ReviewerPool)
  private readonly reviewers!: ReviewerPool;

  @Inject(ChangeGrouper)
  private readonly grouper!: ChangeGrouper;

  @Inject(ReplayCandidates)
  private readonly replay!: ReplayCandidates;

  @Inject(ContextWindows)
  private readonly windows!: ContextWindows;

  @Use(RuleFiles)
  private readonly ruleFiles!: RuleFiles;

  public async execute(state: ReviewerStepNeeds, context: StepContext) {
    const { config, reviewerClient, judgeClient, log, change, reviewed, plan, skillList } = state;
    const { grant } = context.run;
    const permissions = HarnessWiring.given(ReviewerHarness, grant);

    log.info("permission group", { group: grant.group, permissions: permissions.join(", ") });

    const rules = await this.ruleFiles.read(change.targetSha, ReviewerContext.SPEC.MAX_RULE_FILE_CHARS);

    for (const skipped of rules.skipped) log.warn("rule file not read", { file: skipped.name, reason: skipped.reason });

    for (const file of rules.files) {
      if (file.name !== RuleFiles.REVIEW) continue;

      log.info("review instructions read", { file: file.name, base: change.targetSha, chars: file.text.length });
    }

    if (rules.reviewChanged) {
      log.warn("review instructions of the change are not in force", {
        file: RuleFiles.REVIEW,
        base: change.targetSha,
      });
    }

    const base = {
      title: change.title,
      description: change.description,
      changedFiles: reviewed.changedFiles,
      skippedFiles: reviewed.skippedFiles,
      ...(reviewed.scope.kind === "incremental"
        ? { since: { sha: reviewed.scope.fromSha, commitMessages: reviewed.commitMessages } }
        : {}),
      known: change.known,
      rules: rules.files,
      skills: skillList,
      ...(change.extraContext === undefined ? {} : { extraContext: change.extraContext }),
      commentLanguage: config.comment_language,
      promptVersion: change.promptVersion,
    };

    const [contextWindow, judgeWindow] = (await this.windows.ofAll(
      [
        { role: "reviewer", model: config.models.reviewer, llm: reviewerClient },
        { role: "judge", model: config.models.judge, llm: judgeClient },
      ],
      log,
    )) as [number, number];

    const { doubleHunks, followUp, partChars, second } = astraSettings(this.env.KERPETEN_ASTRA_REVIEW);

    const startChars = Math.max(
      this.reviewers.startChars(base),
      second === undefined
        ? 0
        : this.reviewers.startChars({ ...base, promptVersion: second.prompt }) +
            (second.includeTitles ? ReviewerContext.SPEC.MAX_DISCUSSED_CHARS : 0),
    );

    const fits = new SessionDiffLimits(
      Math.min(contextWindow, judgeWindow),
      ReviewerContext.SPEC.MAX_PATCH_CHARS,
      startChars,
    );

    const oneSession = config.limits.max_reviewer_parallel === 1;

    const limits = {
      budgetChars: oneSession
        ? fits.budgetChars
        : Math.min(partChars ?? ChangeGroupLimits.BUDGET_CHARS, fits.budgetChars),
      limitChars: fits.limitChars,
    };

    log.info("diff part size", {
      start_chars: startChars,
      part_chars: limits.budgetChars,
      cut_chars: limits.limitChars,
    });

    const groups = this.grouper.group({ files: reviewed.files, patch: reviewed.patch }, limits);

    if (this.replay.on) {
      log.info("astra replay", { parts: groups.length });

      return {
        review: this.reviewers.replayed({ base, groups, patchLimit: limits.limitChars }, reviewerClient),
        judgeWindow,
      };
    }

    const review = await this.reviewers.review(
      { base, groups, patchLimit: limits.limitChars },
      {
        llm: reviewerClient,
        ...(second === undefined
          ? {}
          : {
              secondReviewer: {
                llm: second.model === "judge" ? judgeClient : reviewerClient,
                contextWindow: second.model === "judge" ? judgeWindow : contextWindow,
                promptVersion: second.prompt,
                includeTitles: second.includeTitles,
              },
            }),
        ...(doubleHunks ? { doubleHunks: true } : {}),
        ...(followUp === undefined ? {} : { followUp }),
        limits: {
          parallel: config.limits.max_reviewer_parallel,
          ...(config.limits.max_tool_calls === undefined ? {} : { maxToolCalls: config.limits.max_tool_calls }),
          durationMinutes: config.limits.max_duration_minutes,
          start: change.start,
        },
        now: this.now,
        log,
        ...(plan === undefined ? {} : { stop: () => plan.adapter.failure }),
        contextWindow,
      },
    );

    log.info("reviewer ended", {
      completed: review.completed,
      parts: review.parts.length,
      findings: review.findings.length,
      steps: review.steps,
      tool_calls: review.toolCalls,
      compactions: review.compactions,
      ms: this.now() - change.start,
      partial: review.partialReason,
      not_reviewed: review.notReviewed.length === 0 ? undefined : review.notReviewed.length,
    });

    return { review, judgeWindow };
  }
}
