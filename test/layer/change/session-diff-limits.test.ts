import { describe, expect, test } from "bun:test";
import { SessionDiffLimits } from "../../../src/layer/change/SessionDiffLimits.ts";

describe("session diff limits", () => {
  test("the start of a session and one part take 45% of the window together, at 3 characters a token, and one file is cut at the size of a part", () => {
    const limits = new SessionDiffLimits(200_000, 400_000);

    expect([SessionDiffLimits.HEAD_SHARE, SessionDiffLimits.CHARS_PER_TOKEN]).toEqual([0.45, 3]);
    expect(limits.budgetChars).toBe(270_000);
    expect(limits.limitChars).toBe(270_000);

    const after = new SessionDiffLimits(200_000, 400_000, 70_000);

    expect(after.budgetChars).toBe(200_000);
    expect(after.limitChars).toBe(200_000);
  });

  test("a part gets a tenth of the window at least, however long the start of the session is", () => {
    expect(SessionDiffLimits.LEAST_SHARE).toBe(0.1);
    expect(new SessionDiffLimits(200_000, 400_000, 250_000).budgetChars).toBe(60_000);
    expect(new SessionDiffLimits(200_000, 400_000, 5_000_000).budgetChars).toBe(60_000);
  });

  test("neither is above the largest diff a message takes", () => {
    const limits = new SessionDiffLimits(1_000_000, 400_000);

    expect(limits.budgetChars).toBe(400_000);
    expect(limits.limitChars).toBe(400_000);
  });

  test("a small window gives small parts", () => {
    const limits = new SessionDiffLimits(16_000, 400_000);

    expect(limits.budgetChars).toBe(21_600);
    expect(limits.limitChars).toBe(21_600);
  });

  test("a 32K window caps head room by the compaction ceiling so compaction retains headroom", () => {
    const thirtyTwo = new SessionDiffLimits(32_000, 400_000);
    const sixtyFour = new SessionDiffLimits(64_000, 400_000);

    expect(thirtyTwo.budgetChars).toBe(Math.floor(16_000 * 3 * 0.6));
    expect(thirtyTwo.limitChars).toBe(28_800);
    expect(sixtyFour.budgetChars).toBe(86_400);
  });

  test("refuses a window that is no whole number of tokens above 0", () => {
    for (const window of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new SessionDiffLimits(window, 400_000)).toThrow(
        "the context window must be a whole number of tokens",
      );
    }
  });

  test("refuses a start that is no whole number of characters", () => {
    for (const start of [-1, 1.5, Number.NaN]) {
      expect(() => new SessionDiffLimits(200_000, 400_000, start)).toThrow(
        "the size of the start of a session must be a whole number of characters",
      );
    }
  });
});
