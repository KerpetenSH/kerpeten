import type { ReviewScope } from "./types/review-workflow.ts";

/** The constants of `reviewReport` and `emptyReport` in `review-utils.ts`, which make the report of a review. */
export class ReviewReport {
  public static readonly WHOLE_CHANGE: ReviewScope = { kind: "full" };
}
