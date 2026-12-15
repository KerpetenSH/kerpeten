import { describe, expect, test } from "bun:test";
import type { ReviewerStage } from "../../../../src/harnesses/review/types/review.ts";
import { GuideStep } from "../../../../src/workflow/review/step/GuideStep.ts";
import type { GuideStepNeeds, ReviewedMergeRequest } from "../../../../src/workflow/review/types/review-workflow.ts";
import { log } from "../../../harnesses/harnesses-utils.ts";
import { config, reviewComponent } from "../review-utils.ts";

const HEAD = "a".repeat(40);

const mergeRequest = { number: 12, headSha: HEAD } as ReviewedMergeRequest;

const review = { completed: true, inputs: [{}], notReviewed: [] } as unknown as ReviewerStage;

const state = {
  config: config("guide: { enabled: true }\n"),
  mergeRequest,
  change: { headSha: HEAD },
  reviewed: { scope: { kind: "full" }, skippedFiles: [] },
  review,
  findings: [],
  log,
} as unknown as GuideStepNeeds;

describe("guide flow step", () => {
  test("a review the guide is not for calls no guide model and says why", async () => {
    const step = await reviewComponent(GuideStep);

    const cases: [GuideStepNeeds, string][] = [
      [{ ...state, mergeRequest: undefined }, "a guide is written only for a merge request"],
      [
        { ...state, reviewed: { ...state.reviewed, scope: { kind: "incremental", fromSha: HEAD } } },
        `this review covers only the commits after ${HEAD}; a guide is written only by a review of the whole change, and the one on the merge request stays`,
      ],
      [{ ...state, review: { ...review, completed: false } }, "the reviewer gave no result"],
      [
        { ...state, review: { ...review, inputs: [review.inputs[0], review.inputs[0], review.inputs[0]] } },
        "the change was reviewed in 3 parts; a guide is written only for a change reviewed in one part",
      ],
      [
        { ...state, review: { ...review, inputs: [review.inputs[0], review.inputs[0]] } },
        "the change was reviewed in 2 parts; a guide is written only for a change reviewed in one part",
      ],
    ] as [GuideStepNeeds, string][];

    for (const [given, reason] of cases) {
      expect(await step.execute(given)).toEqual({ guide: { kind: "skipped", reason } });
    }
  });
});
