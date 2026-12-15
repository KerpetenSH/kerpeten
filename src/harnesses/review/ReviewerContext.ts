import { DataFence } from "@kerpetensh/harness-kit";
import { ChangeSections } from "./ChangeSections.ts";
import type { ChangeSplit, ReviewerContextSpec, ReviewerMessage } from "./types/review.ts";

/**
 * One message of a reviewer session: `change` says what the change is, and `diff` gives the diff of one part. The
 * diff holds no word on what to do with it, so that it stays the same text for every session that gets it.
 */
export class ReviewerContext {
  public static readonly SPEC: ReviewerContextSpec = {
    MAX_PATCH_CHARS: 400_000,
    MAX_DISCUSSED_ITEMS: 200,
    MAX_DISCUSSED_CHARS: 40_000,
    MAX_COMMENTS: 100,
    MAX_COMMENT_CHARS: 4_000,
    MAX_COMMENTS_CHARS: 40_000,
    MAX_TEXT_CHARS: 20_000,
    MAX_CHANGED_FILES: 2_000,
    MAX_CHANGED_FILES_CHARS: 100_000,
    MAX_SKIPPED_FILES: 200,
    MAX_SKIPPED_FILES_CHARS: 10_000,
    MAX_RULE_FILE_CHARS: 40_000,
  };

  public readonly text: string;
  public readonly notes: readonly string[];

  public constructor(message: ReviewerMessage, nonce: string) {
    const notes: string[] = [];
    const fence = new DataFence(nonce);

    this.text = fence.render(this.sections(message, fence, notes));
    this.notes = notes;
  }

  private sections(message: ReviewerMessage, fence: DataFence, notes: string[]): readonly string[] {
    const change = new ChangeSections(ReviewerContext.SPEC, (name, body) => fence.block(name, body), "reviewer");
    const { split } = message;

    if (message.kind === "change") return [...change.head(message.change, split, notes), this.announcement(split)];

    return change.diff(message.change, split, notes);
  }

  private announcement(split: ChangeSplit): string {
    if (!split.oneSession || split.parts < 2) return "The diff comes in the next message.";

    const from =
      split.from === undefined || split.from < 2
        ? ""
        : ` This session starts at part ${split.from}: the parts before it are reviewed already.`;

    return `The diff of the change comes in ${split.parts} parts by files, one message each.${from} The next part comes when you end the part before it.`;
  }
}
