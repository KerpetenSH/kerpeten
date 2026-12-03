import {
  type After,
  type OptionalGap,
  type PermissionGrant,
  PermissionGroupError,
  Workflow,
  WorkflowBase,
} from "@kerpetensh/harness-kit";
import { ReviewInputError } from "../../harnesses/review/ReviewInputError.ts";
import { reportBasis, reviewReport } from "./review-utils.ts";
import { CandidateStep } from "./step/CandidateStep.ts";
import { ChangeStep } from "./step/ChangeStep.ts";
import { CommentPlanStep } from "./step/CommentPlanStep.ts";
import { CommentWriteStep } from "./step/CommentWriteStep.ts";
import { JudgeStep } from "./step/JudgeStep.ts";
import { MergeRequestStep } from "./step/MergeRequestStep.ts";
import { ReviewerStep } from "./step/ReviewerStep.ts";
import { ReviewScopeStep } from "./step/ReviewScopeStep.ts";
import { ScoreStep } from "./step/ScoreStep.ts";
import { SkillReportStep } from "./step/SkillReportStep.ts";
import { SkillStep } from "./step/SkillStep.ts";
import { WrittenCommentStep } from "./step/WrittenCommentStep.ts";
import type { ReviewInput, ReviewResult } from "./types/review-workflow.ts";

/**
 * The local review: reads the merge request when the review is of one, reads the change and the comments Kerpeten
 * already wrote to the merge request, chooses which part of the change to review, lists the skills of the repository,
 * runs the reviewer on it, filters its findings, judges and scores the kept ones, plans the comments of the merge
 * request, writes them unless the review is a dry run, and reports the result, with what became of each skill. A dry
 * run and a review of no merge request write nothing. An empty change ends after the change flow step, and writes
 * nothing either.
 *
 * The first review of a merge request covers its whole change. A later one is incremental: it covers only the commits
 * after the last reviewed commit, which the summary comment of the run's own account names and which is kept nowhere
 * else. When that commit cannot be used, the review covers the whole change and its result says why; `full` in the
 * input asks for the whole change. When nothing came after the last reviewed commit, the review ends after the scope
 * flow step: no model is called and nothing is written. A dry run chooses its scope in the same way.
 *
 * The kit checks the run's grant against the reviewer and the judge before git is touched. Expected failures and
 * partial runs are part of the result, and so is a comment that could not be written; a wrong input, a refused grant
 * among them, throws `ReviewInputError`.
 */
@Workflow({
  name: "review",
  description:
    "Reviews the change between the base branch and HEAD, or the change of a merge request whose last commit is HEAD: reads the change, chooses the whole change or, for a merge request that was reviewed before, only the commits after the last reviewed one, lists the skills the repository holds on the branch the change goes into, runs the reviewer, keeps the findings that point at real lines, has the judge check them, scores them, plans the comments of a merge request, writes them unless the review is a dry run and reports the result.",
  steps: [
    MergeRequestStep,
    ChangeStep,
    WrittenCommentStep,
    ReviewScopeStep,
    SkillStep,
    ReviewerStep,
    CandidateStep,
    JudgeStep,
    ScoreStep,
    CommentPlanStep,
    CommentWriteStep,
    SkillReportStep,
  ],
})
export class ReviewWorkflow extends WorkflowBase<ReviewInput, After<typeof SkillReportStep>, ReviewResult> {
  protected override group(input: ReviewInput): string | undefined {
    return input.group;
  }

  /** Logs each optional use of the reviewer's and the judge's tools that the run's grant does not give. */
  protected override admit(input: ReviewInput, _grant: PermissionGrant, gaps: readonly OptionalGap[]): void {
    for (const gap of gaps) input.log.info("optional capability not given", { ...gap });
  }

  /** A permission group the program does not have, or one the kit refused, is a wrong input; every other error is thrown as it is. */
  protected override rescue(error: unknown): never {
    if (error instanceof PermissionGroupError) throw new ReviewInputError(error.message);

    throw error;
  }

  protected finish(state: After<typeof SkillReportStep>): ReviewResult {
    return reviewReport(reportBasis(state.change, state.reviewed), state);
  }
}
