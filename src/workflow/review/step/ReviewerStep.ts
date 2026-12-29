import { Inject, Service } from "@asenajs/ioc";
import { HarnessWiring, type StepContext, toolSpec, Use } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { Telemetry } from "../../../capability/telemetry/Telemetry.ts";
import { ContextWindows } from "../../../harnesses/ContextWindows.ts";
import { toolChars } from "../../../harnesses/harnesses-utils.ts";
import { ReviewerContext } from "../../../harnesses/review/ReviewerContext.ts";
import { ReviewerHarness } from "../../../harnesses/review/ReviewerHarness.ts";
import { ReviewerPool } from "../../../harnesses/review/ReviewerPool.ts";
import { RuleFiles } from "../../../harnesses/review/RuleFiles.ts";
import { ChangeGrouper } from "../../../layer/change/ChangeGrouper.ts";
import { ChangeGroupLimits } from "../../../layer/change/ChangeGroupLimits.ts";
import { SessionDiffLimits } from "../../../layer/change/SessionDiffLimits.ts";
import type { ReviewerCall, ReviewerStepNeeds } from "../types/review-workflow.ts";

/** A `REVIEW.md` longer than the reviewer's input stops the review; it is never cut. */
@Service()
export class ReviewerStep {
  public static readonly NORMAL_MAX_TOOL_CALLS = 24;

  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(ReviewerPool)
  private readonly reviewers!: ReviewerPool;

  @Inject(ChangeGrouper)
  private readonly grouper!: ChangeGrouper;

  @Inject(ContextWindows)
  private readonly windows!: ContextWindows;

  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

  @Use(RuleFiles)
  private readonly ruleFiles!: RuleFiles;

  public async execute(state: ReviewerStepNeeds, context: StepContext) {
    const { config, reviewerClient, judgeClient, log, change, reviewed, plan, skillList, mcpTools, comments } = state;
    const { grant } = context.run;
    const permissions = HarnessWiring.given(ReviewerHarness, grant);

    log.info("permission group", { group: grant.group, permissions: permissions.join(", ") });

    const rules = await this.ruleFiles.read(change.targetSha, ReviewerContext.SPEC.MAX_RULE_FILE_CHARS, {
      text: state.central?.review_md,
      alone: state.central?.enforcement_mode === "backend_only",
    });

    for (const skipped of rules.skipped) log.warn("rule file not read", { file: skipped.name, reason: skipped.reason });

    for (const file of rules.files) {
      if (file.name === RuleFiles.ORGANIZATION) {
        log.info("review instructions of the organization read", { chars: file.text.length });
      }

      if (file.name !== RuleFiles.REVIEW) continue;

      log.info("review instructions read", { file: file.name, base: change.targetSha, chars: file.text.length });
    }

    if (rules.reviewChanged) {
      log.warn("review instructions of the change are not in force", {
        file: RuleFiles.REVIEW,
        base: change.targetSha,
      });
    }

    const thumbed = state.thumbsDowns?.thumbed ?? [];
    const onThisRequest = new Set(thumbed.map((comment) => comment.fingerprint));
    const changedFiles = new Set(reviewed.changedFiles);

    const remembered = (state.memory?.known ?? []).filter(
      (item) => changedFiles.has(item.file) && !onThisRequest.has(item.fingerprint),
    );

    const base = {
      title: change.title,
      description: change.description,
      changedFiles: reviewed.changedFiles,
      skippedFiles: reviewed.skippedFiles,
      ...(reviewed.scope.kind === "incremental"
        ? { since: { sha: reviewed.scope.fromSha, commitMessages: reviewed.commitMessages } }
        : {}),
      known: [
        ...change.known,
        ...[...thumbed, ...remembered].map(({ title, file, reason }) => ({
          title,
          file,
          ...(reason === undefined ? {} : { reason }),
        })),
      ],
      ...(comments === undefined ? {} : { comments }),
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

    const startChars = this.reviewers.startChars(base) + toolChars(mcpTools.map((tool) => toolSpec(tool)));

    const fits = new SessionDiffLimits(
      Math.min(contextWindow, judgeWindow),
      ReviewerContext.SPEC.MAX_PATCH_CHARS,
      startChars,
    );

    const oneSession = config.limits.max_reviewer_parallel === 1;

    const limits = {
      budgetChars: oneSession ? fits.budgetChars : Math.min(ChangeGroupLimits.BUDGET_CHARS, fits.budgetChars),
      limitChars: fits.limitChars,
    };

    log.info("diff part size", {
      start_chars: startChars,
      part_chars: limits.budgetChars,
      cut_chars: limits.limitChars,
    });

    const groups = this.grouper.group({ files: reviewed.files, patch: reviewed.patch }, limits);

    const heavy = config.models.reviewer.profile === "heavy";

    const maxToolCalls = config.limits.max_tool_calls ?? (heavy ? undefined : ReviewerStep.NORMAL_MAX_TOOL_CALLS);

    const reviewerCall: ReviewerCall = {
      request: { base, groups, patchLimit: limits.limitChars },
      options: {
        llm: reviewerClient,
        limits: {
          parallel: config.limits.max_reviewer_parallel,
          ...(maxToolCalls === undefined ? {} : { maxToolCalls }),
          durationMinutes: config.limits.max_duration_minutes,
          start: change.start,
        },
        ...(heavy ? {} : { followUp: false }),
        now: this.now,
        log,
        ...(plan === undefined ? {} : { stop: () => plan.adapter.failure }),
        contextWindow,
        ...(mcpTools.length === 0 ? {} : { tools: mcpTools }),
      },
    };

    const review = await this.telemetry.span("review.reviewer", { "kerpeten.part.count": groups.length }, () =>
      this.reviewers.review(reviewerCall.request, reviewerCall.options),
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

    return { review, reviewerCall, judgeWindow };
  }
}
