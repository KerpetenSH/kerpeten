import type { ReviewScope } from "./types/review-workflow.ts";

export class ReviewReport {
  public static readonly WHOLE_CHANGE: ReviewScope = { kind: "full" };
}
