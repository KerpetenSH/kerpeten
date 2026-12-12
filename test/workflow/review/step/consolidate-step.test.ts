import { afterEach, describe, expect, test } from "bun:test";
import type { ConsolidateOutput } from "../../../../src/harnesses/review/types/consolidate.ts";
import { ConsolidateStep } from "../../../../src/workflow/review/step/ConsolidateStep.ts";
import { runStep } from "../../../app/app-utils.ts";
import { mockClient } from "../../../test-utils.ts";
import { cleanDirs, good, repoWithBranch, reviewComponent, skilled } from "../review-utils.ts";

afterEach(cleanDirs);

describe("consolidate flow step", () => {
  test("merges duplicate candidates and adds consolidation usage", async () => {
    const { repo } = repoWithBranch();
    const duplicate = { ...good, title: "Duplicate divisor bug" };
    const distinct = { ...good, category: "security" as const, title: "Other" };
    const kept = [good, duplicate, distinct];

    const answer: ConsolidateOutput = {
      groups: [
        {
          keep: 1,
          merge: [2],
          title: "Consolidated zero check",
          body: "Combined explanation.",
          fix: "Guard before dividing.",
        },
      ],
    };

    const mock = mockClient([{ text: JSON.stringify(answer) }]);
    const base = await skilled(repo);

    const added = await runStep(await reviewComponent(ConsolidateStep), {
      ...base,
      judgeClient: mock.client,
      candidates: { kept, parts: [1, 1, 2], dropped: {}, clipped: 0 },
    });

    expect(added.consolidated.merged).toBe(1);
    expect(added.consolidated.usage).toHaveLength(1);
    expect(added.consolidated.candidates.dropped).toEqual({ duplicate: 1 });
    expect(added.consolidated.candidates.parts).toEqual([1, 2]);

    expect(added.consolidated.candidates.kept.map((finding) => finding.title)).toEqual([
      "Consolidated zero check",
      "Other",
    ]);
  });

  test("skips calling judgeClient when one finding remains", async () => {
    const { repo } = repoWithBranch();
    const mock = mockClient([]);
    const base = await skilled(repo);
    const single = { kept: [good], parts: [1], dropped: {}, clipped: 0 };

    const added = await runStep(await reviewComponent(ConsolidateStep), {
      ...base,
      judgeClient: mock.client,
      candidates: single,
    });

    expect(added.consolidated).toEqual({ candidates: single, usage: [], merged: 0 });
    expect(mock.calls).toHaveLength(0);
  });

  test("with KERPETEN_ASTRA_REPLAY leaves the candidates as they are and calls no model", async () => {
    const { repo } = repoWithBranch();
    const mock = mockClient([]);
    const base = await skilled(repo);

    const replayed = {
      kept: [good, { ...good, title: "Duplicate divisor bug" }],
      parts: [1, 1],
      dropped: {},
      clipped: 0,
    };

    const step = await reviewComponent(ConsolidateStep, () => 0, { KERPETEN_ASTRA_REPLAY: "replay.json" });

    const added = await runStep(step, { ...base, judgeClient: mock.client, candidates: replayed });

    expect(added.consolidated).toEqual({ candidates: replayed, usage: [], merged: 0 });
    expect(mock.calls).toHaveLength(0);
  });
});
