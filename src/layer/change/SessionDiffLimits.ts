import type { GroupLimits } from "./types/group.ts";

/**
 * How much diff one message of a session holds: a part takes a quarter of the context window at most, which leaves
 * room to read files, and one file's diff is cut at half of it, so that it fits after a compaction.
 */
export class SessionDiffLimits implements GroupLimits {
  /** Taken low, so that a number of characters is never more tokens than it was counted as. */
  private static readonly CHARS_PER_TOKEN = 3;

  private static readonly PART_SHARE = 0.25;

  private static readonly CUT_SHARE = 0.5;

  public readonly budgetChars: number;
  public readonly limitChars: number;

  public constructor(contextWindow: number, maxChars: number) {
    if (!Number.isSafeInteger(contextWindow) || contextWindow < 1) {
      throw new Error(`the context window must be a whole number of tokens above 0, not ${contextWindow}`);
    }

    const chars = contextWindow * SessionDiffLimits.CHARS_PER_TOKEN;

    this.limitChars = Math.max(1, Math.min(maxChars, Math.floor(chars * SessionDiffLimits.CUT_SHARE)));
    this.budgetChars = Math.max(1, Math.min(this.limitChars, Math.floor(chars * SessionDiffLimits.PART_SHARE)));
  }
}
