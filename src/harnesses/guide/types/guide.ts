import type { PartialReason } from "@kerpetensh/harness-kit";
import type { z } from "zod";
import type { SkippedFile } from "../../../layer/change/types/change.ts";
import type { ChangeInput, JudgedFinding, JudgeLabelFields, ReviewerFinding } from "../../review/types/review.ts";
import type { UsageEntry } from "../../types/harnesses.ts";
import type { guideOutput, guideStage, guideStop } from "../schemas/guide-output-schema.ts";

export type GuideOutput = z.infer<typeof guideOutput>;

export type GuideStage = z.infer<typeof guideStage>;

export type GuideStopOutput = z.infer<typeof guideStop>;

export type ScoredFinding = ReviewerFinding & JudgeLabelFields;

/**
 * `change` is what the reviewer of the one part of the change was given, without the list of skills. `findings` are
 * the scored findings of the review.
 */
export interface GuideRequest {
  readonly change: ChangeInput;
  readonly findings: readonly ScoredFinding[];
  readonly commentLanguage: string;
  readonly promptVersion: string;
}

/** `refusal` is what the last guide the model wrote got wrong in its files, when the run ended without a guide. */
export interface GuideRun {
  readonly output: GuideOutput | undefined;
  readonly partialReason: PartialReason | undefined;
  readonly error: string | undefined;
  readonly refusal: string | undefined;
  readonly usage: UsageEntry;
  readonly toolCalls: number;
}

export interface GuideFinding {
  readonly file: string;
  readonly start_line: number;
  readonly end_line: number;
  readonly title: string;
  readonly priority: ScoredFinding["priority"];
  readonly score: number;
  readonly action: ScoredFinding["action"];
}

export interface GuideStop extends GuideStopOutput {
  readonly findings: readonly GuideFinding[];
}

/**
 * The guide of one commit. `mechanical` are the files the change filter dropped, `notReviewed` the changed files the
 * review did not read whole, and `otherFindings` the findings whose file is in no stop.
 */
export interface ReviewGuide {
  readonly headSha: string;
  readonly summary: string;
  readonly stages: readonly GuideStage[];
  readonly stops: readonly GuideStop[];
  readonly mechanical: readonly SkippedFile[];
  readonly notReviewed: readonly string[];
  readonly otherFindings: readonly GuideFinding[];
}

/** What became of the guide of a review: written into `guide`, or `skipped` with the reason. */
export type GuideOutcome =
  | { readonly kind: "guide"; readonly guide: ReviewGuide }
  | { readonly kind: "skipped"; readonly reason: string };

export interface PlacedGuideInput {
  readonly output: GuideOutput;
  readonly headSha: string;
  readonly findings: readonly JudgedFinding[];
  readonly skippedFiles: readonly SkippedFile[];
  readonly notReviewed: readonly string[];
}

export interface GuideContextSpec {
  readonly MAX_FINDINGS: number;
  readonly MAX_LINE_CHARS: number;
}
