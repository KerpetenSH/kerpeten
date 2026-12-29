import type { AddsOf } from "@kerpetensh/harness-kit";
import type { WrittenComment } from "../../../../src/layer/comment/types/comment.ts";
import type { CandidateStep } from "../../../../src/workflow/review/step/CandidateStep.ts";
import type { ChangeStep } from "../../../../src/workflow/review/step/ChangeStep.ts";
import type { ConsolidateStep } from "../../../../src/workflow/review/step/ConsolidateStep.ts";
import type { McpToolStep } from "../../../../src/workflow/review/step/McpToolStep.ts";
import type { ReviewerStep } from "../../../../src/workflow/review/step/ReviewerStep.ts";
import type { ReviewScopeStep } from "../../../../src/workflow/review/step/ReviewScopeStep.ts";
import type { SkillStep } from "../../../../src/workflow/review/step/SkillStep.ts";
import type { ReviewInput } from "../../../../src/workflow/review/types/review-workflow.ts";

export type ChangedState = ReviewInput &
  AddsOf<typeof ChangeStep> & {
    readonly written: readonly WrittenComment[] | undefined;
  };

export type ScopedState = ChangedState & AddsOf<typeof ReviewScopeStep>;

export type SkilledState = ScopedState & AddsOf<typeof SkillStep> & AddsOf<typeof McpToolStep>;

export type ConsolidatedState = SkilledState &
  Omit<AddsOf<typeof ReviewerStep>, "reviewerCall"> &
  AddsOf<typeof CandidateStep> &
  AddsOf<typeof ConsolidateStep>;
