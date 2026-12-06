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
import { ConsolidateStep } from "./step/ConsolidateStep.ts";
import { JudgeStep } from "./step/JudgeStep.ts";
import { ReviewerStep } from "./step/ReviewerStep.ts";
import { ReviewScopeStep } from "./step/ReviewScopeStep.ts";
import { ScoreStep } from "./step/ScoreStep.ts";
import { SkillReportStep } from "./step/SkillReportStep.ts";
import { SkillStep } from "./step/SkillStep.ts";
import { WrittenCommentStep } from "./step/WrittenCommentStep.ts";
import type { ReviewInput, ReviewResult } from "./types/review-workflow.ts";

/**
 * Expected failures, partial runs and comments that could not be written are part of the result; a wrong input, a
 * refused grant among them, throws `ReviewInputError`.
 */
@Workflow({
  name: "review",
  description:
    "Reviews the change between the base branch and HEAD, or the change of a merge request whose last commit is HEAD: reads the change, chooses the whole change or, for a merge request that was reviewed before, only the commits after the last reviewed one, lists the skills the repository holds on the branch the change goes into, runs the reviewer, keeps the findings that point at real lines, merges duplicate findings, has the judge check them, scores them, plans the comments of a merge request, writes them unless the review is a dry run and reports the result.",
  steps: [
    ChangeStep,
    WrittenCommentStep,
    ReviewScopeStep,
    SkillStep,
    ReviewerStep,
    CandidateStep,
    ConsolidateStep,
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

  protected override admit(input: ReviewInput, _grant: PermissionGrant, gaps: readonly OptionalGap[]): void {
    for (const gap of gaps) input.log.info("optional capability not given", { ...gap });
  }

  protected override rescue(error: unknown): never {
    if (error instanceof PermissionGroupError) throw new ReviewInputError(error.message);

    throw error;
  }

  protected finish(state: After<typeof SkillReportStep>): ReviewResult {
    return reviewReport(reportBasis(state.change, state.reviewed), state);
  }
}
