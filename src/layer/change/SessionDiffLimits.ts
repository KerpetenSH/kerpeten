import { ContextGauge } from "@kerpetensh/harness-kit";
import type { GroupLimits } from "./types/group.ts";

/**
 * How much diff a part holds. The start of a session takes `HEAD_SHARE` of the window and `CEILING_HEAD_SHARE` of
 * the compaction ceiling at most; a part gets `LEAST_SHARE` at least.
 */
export class SessionDiffLimits implements GroupLimits {
  /** Taken low, so that a number of characters is never more tokens than it was counted as. */
  public static readonly CHARS_PER_TOKEN = 3;

  public static readonly HEAD_SHARE = 0.45;

  public static readonly CEILING_HEAD_SHARE = 0.6;

  public static readonly LEAST_SHARE = 0.1;

  public readonly budgetChars: number;
  public readonly limitChars: number;

  public constructor(contextWindow: number, maxChars: number, startChars = 0) {
    if (!Number.isSafeInteger(contextWindow) || contextWindow < 1) {
      throw new Error(`the context window must be a whole number of tokens above 0, not ${contextWindow}`);
    }

    if (!Number.isSafeInteger(startChars) || startChars < 0) {
      throw new Error(`the size of the start of a session must be a whole number of characters, not ${startChars}`);
    }

    const chars = contextWindow * SessionDiffLimits.CHARS_PER_TOKEN;
    const ceiling = new ContextGauge(contextWindow).ceiling ?? contextWindow;
    const least = Math.floor(chars * SessionDiffLimits.LEAST_SHARE);

    const headCap = Math.min(
      Math.floor(chars * SessionDiffLimits.HEAD_SHARE),
      Math.floor(ceiling * SessionDiffLimits.CHARS_PER_TOKEN * SessionDiffLimits.CEILING_HEAD_SHARE),
    );

    const room = Math.max(least, headCap - startChars);

    this.limitChars = Math.max(1, Math.min(maxChars, room));
    this.budgetChars = this.limitChars;
  }
}
