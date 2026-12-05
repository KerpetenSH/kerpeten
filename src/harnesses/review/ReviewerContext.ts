import { Context, ContextBase } from "@kerpetensh/harness-kit";
import { ChangeSections } from "./ChangeSections.ts";
import type { ChangeSplit, ReviewerContextSpec, ReviewerMessage } from "./types/review.ts";

/** One message of a reviewer session: `change` says what the change is, and `diff` gives the diff of one part. */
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
export class ReviewerContext extends ContextBase<ReviewerContextSpec, ReviewerMessage> {
  protected sections(message: ReviewerMessage, notes: string[]): readonly string[] {
    const change = new ChangeSections(this.spec, (name, body) => this.dataBlock(name, body), "reviewer");
    const { split } = message;

    if (message.kind === "change") return [...change.head(message.change, split, notes), this.announcement(split)];

    return [...change.diff(message.change, split, notes), this.task(split)];
  }

  private announcement(split: ChangeSplit): string {
    if (split.oneSession && split.parts > 1) {
      return `The diff of the change comes in ${split.parts} parts by files, one message each. The next part comes when you end the part before it.`;
    }

    return "The diff comes in the next message.";
  }

  private task(split: ChangeSplit): string {
    if (split.oneSession && split.parts > 1) {
      return "Review this part now. Write every defect you suspect into the notebook. When you are done with this part, end with a short reply without a tool call, as your instructions describe.";
    }

    return "Review the change now. Write every defect you suspect into the notebook. When you are done, end with a short reply without a tool call, as your instructions describe.";
  }
}
