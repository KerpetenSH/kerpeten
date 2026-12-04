import { Inject } from "@asenajs/ioc";
import { type After, contextSpec, FlowStep, FlowStepBase, HarnessWiring, Use } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { ReviewerContext } from "../../../harnesses/review/ReviewerContext.ts";
import { ReviewerHarness } from "../../../harnesses/review/ReviewerHarness.ts";
import { ReviewerPool } from "../../../harnesses/review/ReviewerPool.ts";
import { RuleFiles } from "../../../harnesses/review/RuleFiles.ts";
import type { ReviewGroup } from "../../../harnesses/review/types/review.ts";
import { ChangeGrouper } from "../../../layer/change/ChangeGrouper.ts";
import { ChangeGroupLimits } from "../../../layer/change/ChangeGroupLimits.ts";
import type { SkillStep } from "./SkillStep.ts";

/**
 * `REVIEW.md` is the file of the branch the change goes into, and one longer than the reviewer's input stops the
 * review; it is never cut.
 */
@FlowStep({
  name: "reviewer",
  description:
    "Reads the project's rule files, splits the reviewed part of the change, the whole change or the commits after the last reviewed one, into groups of files and runs the reviewer model on each group in a session of its own, with the tools of the permission group, within the time counted from the start of the review.",
})
export class ReviewerStep extends FlowStepBase {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(ReviewerPool)
  private readonly reviewers!: ReviewerPool;

  @Inject(ChangeGrouper)
  private readonly grouper!: ChangeGrouper;

  @Use(RuleFiles)
  private readonly ruleFiles!: RuleFiles;

  public async execute(state: After<typeof SkillStep>) {
    const { config, reviewerClient, log, change, reviewed, plan, skillList } = state;
    const { grant } = this.run;
    const permissions = HarnessWiring.given(ReviewerHarness, grant);

    log.info("permission group", { group: grant.group, permissions: permissions.join(", ") });

    const rules = await this.ruleFiles.read(change.targetSha, contextSpec(ReviewerContext).MAX_RULE_FILE_CHARS);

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

    const grouped = this.grouper.group({ files: reviewed.files, patch: reviewed.patch }, config.tests, {
      budgetChars: ChangeGroupLimits.BUDGET_CHARS,
      limitChars: contextSpec(ReviewerContext).MAX_PATCH_CHARS,
    });

    const groups: ReviewGroup[] = [
      ...grouped.code.map((group) => ({ kind: "code" as const, group })),
      ...grouped.tests.map((group) => ({ kind: "tests" as const, group })),
    ];

    const review = await this.reviewers.review(
      {
        base: {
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
        },
        groups,
      },
      {
        llm: reviewerClient,
        limits: {
          parallel: config.limits.max_reviewer_parallel,
          ...(config.limits.max_tool_calls === undefined ? {} : { maxToolCalls: config.limits.max_tool_calls }),
          durationMinutes: config.limits.max_duration_minutes,
          start: change.start,
        },
        now: this.now,
        log,
        ...(plan === undefined ? {} : { stop: () => plan.adapter.failure }),
      },
    );

    log.info("reviewer ended", {
      completed: review.completed,
      parts: review.parts.length,
      findings: review.findings.length,
      steps: review.steps,
      tool_calls: review.toolCalls,
      ms: this.now() - change.start,
      partial: review.partialReason,
      not_reviewed: review.notReviewed.length === 0 ? undefined : review.notReviewed.length,
    });

    return { review };
  }
}
