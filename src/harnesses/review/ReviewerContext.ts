import { Context, ContextBase } from "@kerpetensh/harness-kit";
import { ChangeSections } from "./ChangeSections.ts";
import type { ReviewerContextSpec, ReviewerRequest } from "./types/review.ts";

@Context({
  MAX_PATCH_CHARS: 400_000,
  MAX_DISCUSSED_ITEMS: 200,
  MAX_DISCUSSED_CHARS: 40_000,
  MAX_TEXT_CHARS: 20_000,
  MAX_CHANGED_FILES: 2_000,
  MAX_CHANGED_FILES_CHARS: 100_000,
  MAX_SKIPPED_FILES: 200,
  MAX_SKIPPED_FILES_CHARS: 10_000,
  MAX_RULE_FILE_CHARS: 40_000,
})
export class ReviewerContext extends ContextBase<ReviewerContextSpec, ReviewerRequest> {
  protected sections(request: ReviewerRequest, notes: string[]): readonly string[] {
    const change = new ChangeSections(this.spec, (name, body) => this.dataBlock(name, body), "reviewer");

    return [
      ...change.sections(request, notes),
      "Review the change now. Write every defect you suspect into the notebook. When you are done, end with a short reply without a tool call, as your instructions describe.",
    ];
  }
}
