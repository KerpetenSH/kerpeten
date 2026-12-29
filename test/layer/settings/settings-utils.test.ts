import { describe, expect, test } from "bun:test";
import { mergedSettings } from "../../../src/layer/settings/settings-utils.ts";

describe("settings of the repository over those of the organization", () => {
  test("a mapping is merged key by key, a list or a value is replaced whole", () => {
    const config = { ignore: ["dist/**"], thresholds: { inline: 70, summary: 40 }, comment_language: "en" };
    const own = { ignore: ["docs/**"], thresholds: { inline: 80 }, guide: { enabled: true } };

    expect(mergedSettings({ config, locked: [] }, own)).toEqual({
      data: {
        ignore: ["docs/**"],
        thresholds: { inline: 80, summary: 40 },
        comment_language: "en",
        guide: { enabled: true },
      },
      ignored: [],
    });
  });

  test("a locked path keeps the organization's value, and only a different value of the repository is reported", () => {
    const config = { models: { judge: { model: "a", effort: "max" } }, ignore: ["dist/**"] };
    const own = { models: { judge: { model: "b", effort: "max" }, reviewer: { model: "c" } }, ignore: ["dist/**"] };

    expect(mergedSettings({ config, locked: ["models.judge", "ignore"] }, own)).toEqual({
      data: {
        models: { judge: { model: "a", effort: "max" }, reviewer: { model: "c" } },
        ignore: ["dist/**"],
      },
      ignored: ["models.judge"],
    });
  });

  test("a locked path the organization does not set cannot be set by the repository", () => {
    expect(mergedSettings({ config: {}, locked: ["thresholds.inline"] }, { thresholds: { inline: 1 } })).toEqual({
      data: {},
      ignored: ["thresholds.inline"],
    });
  });

  test("a value in the place of a mapping does not remove a locked path below it", () => {
    const config = { thresholds: { inline: 70 } };

    expect(mergedSettings({ config, locked: ["thresholds.inline"] }, { thresholds: null })).toEqual({
      data: config,
      ignored: ["thresholds"],
    });
  });

  test("a lock is a whole path and does not hold a key that only starts like it", () => {
    expect(mergedSettings({ config: { ignore: [] }, locked: ["ignore"] }, { ignore_more: 1 })).toEqual({
      data: { ignore: [], ignore_more: 1 },
      ignored: [],
    });
  });
});
