import type { CallUsage, HarnessLogger } from "@kerpetensh/harness-kit";
import type { z } from "zod";
import type { ProviderLlm } from "../../types/harnesses.ts";
import type { consolidateOutput, mergeGroup } from "../schemas/consolidate-output-schema.ts";
import type { Candidates, ReviewerFinding } from "./review.ts";

export type MergeGroup = z.infer<typeof mergeGroup>;

export type ConsolidateOutput = z.infer<typeof consolidateOutput>;

export interface ConsolidateContextInput {
  readonly title: string;
  readonly description: string;
  readonly findings: readonly ReviewerFinding[];
}

export interface ConsolidateContextSpec {
  readonly MAX_TEXT_CHARS: number;
  readonly MAX_EVIDENCE_ITEMS: number;
  readonly MAX_LINE_CHARS: number;
}

export interface ConsolidateRequest {
  readonly title: string;
  readonly description: string;
  readonly candidates: Candidates;
  readonly commentLanguage: string;
}

export interface ConsolidateOptions {
  readonly llm: ProviderLlm;
  readonly deadlineMs: number;
  readonly now: () => number;
  readonly log: HarnessLogger;
  readonly nonce?: string;
  readonly stop?: () => Error | undefined;
}

export interface AppliedConsolidation {
  readonly candidates: Candidates;
  readonly merged: number;
}

export interface ConsolidatedCandidates extends AppliedConsolidation {
  readonly usage: readonly CallUsage[];
}

export interface SameDefectRequest extends Omit<ConsolidateRequest, "candidates"> {
  readonly findings: readonly ReviewerFinding[];
}

/** Each group holds places in the list of findings, counted from 0 and in their order; the others are alone. */
export interface SameDefects {
  readonly groups: readonly (readonly number[])[];
  readonly usage: readonly CallUsage[];
}

export interface GroupedFindings {
  readonly groups: readonly MergeGroup[];
  readonly usage: readonly CallUsage[];
}
