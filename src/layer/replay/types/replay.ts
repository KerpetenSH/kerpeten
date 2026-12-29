import type { JudgedFinding } from "../../../harnesses/review/types/review.ts";
import type { JudgedExtraReviews, KnownFinding } from "../../comment/types/comment.ts";

/** The findings of a run record as the comment planner takes them. */
export interface ReplayedFindings {
  readonly findings: readonly JudgedFinding[];
  readonly known: readonly KnownFinding[];
  readonly extras?: JudgedExtraReviews;
}
