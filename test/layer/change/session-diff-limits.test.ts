import { describe, expect, test } from "bun:test";
import { SessionDiffLimits } from "../../../src/layer/change/SessionDiffLimits.ts";

describe("session diff limits", () => {
  test("a part takes a quarter of the window and the diff of one file is cut at half of it, at 3 characters a token", () => {
    const limits = new SessionDiffLimits(200_000, 400_000);

    expect(limits.budgetChars).toBe(150_000);
    expect(limits.limitChars).toBe(300_000);
  });

  test("neither is above the largest diff a message takes", () => {
    const limits = new SessionDiffLimits(1_000_000, 400_000);

    expect(limits.budgetChars).toBe(400_000);
    expect(limits.limitChars).toBe(400_000);
  });

  test("a small window gives small parts", () => {
    const limits = new SessionDiffLimits(16_000, 400_000);

    expect(limits.budgetChars).toBe(12_000);
    expect(limits.limitChars).toBe(24_000);
  });

  test("refuses a window that is no whole number of tokens above 0", () => {
    for (const window of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new SessionDiffLimits(window, 400_000)).toThrow(
        "the context window must be a whole number of tokens",
      );
    }
  });
});
