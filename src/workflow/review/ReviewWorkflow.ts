import {
  FlowWorkflowBase,
  type OptionalGap,
  type PermissionGrant,
  PermissionGroupError,
  Workflow,
} from "@kerpetensh/harness-kit";
import { ReviewInputError } from "../../harnesses/review/ReviewInputError.ts";
import { reviewFlow } from "./review-utils.ts";
import type { ReviewInput } from "./types/review-workflow.ts";

/**
 * Expected failures, partial runs and comments that could not be written are part of the result; a wrong input, a
 * refused grant among them, throws `ReviewInputError`.
 */
@Workflow({
  name: "review",
  description:
    "Reviews the change between the base branch and HEAD, or the change of a merge request whose last commit is HEAD: reads the change, chooses the whole change or, for a merge request that was reviewed before, only the commits after the last reviewed one, lists the skills the repository holds on the branch the change goes into, runs the reviewer, keeps the findings that point at real lines, merges duplicate findings, has the judge check them, scores them, plans the comments of a merge request, writes them unless the review is a dry run and reports the result.",
  flow: reviewFlow(),
})
export class ReviewWorkflow extends FlowWorkflowBase<ReturnType<typeof reviewFlow>> {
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
}
