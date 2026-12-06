import { type CallUsage, UsageTally } from "@kerpetensh/harness-kit";
import { PlatformChoiceError } from "../../capability/platform/PlatformChoiceError.ts";
import { PlatformError } from "../../capability/platform/PlatformError.ts";
import { parseCommentRef } from "../../capability/platform/platform-utils.ts";
import { usageEntry } from "../../harnesses/harnesses-utils.ts";
import { ReviewInputError } from "../../harnesses/review/ReviewInputError.ts";
import type { JudgedFinding } from "../../harnesses/review/types/review.ts";
import type { UsageEntry } from "../../harnesses/types/harnesses.ts";
import { readCommentMarker } from "../../layer/comment/comment-utils.ts";
import type {
  ConfigNotice,
  ReviewedCommits,
  WrittenComment,
  WrittenSummary,
} from "../../layer/comment/types/comment.ts";
import { ReviewReport } from "./ReviewReport.ts";
import type {
  ConfigSource,
  ReportBasis,
  ReportHead,
  ReviewedChange,
  ReviewOutcome,
  ReviewResult,
} from "./types/review-workflow.ts";

export function judgedNothing(findings: readonly JudgedFinding[]): boolean {
  return findings.length > 0 && findings.every((finding) => "judge_error" in finding);
}

export function mergeRequestReadError(number: number, error: unknown): unknown {
  if (!(error instanceof PlatformError) && !(error instanceof PlatformChoiceError)) return error;

  const message = `--mr ${number}: ${error.message}`;

  if (error instanceof PlatformError && error.kind === "failed") return new PlatformError("failed", message);

  return new ReviewInputError(message);
}

export function summaryComments(written: readonly WrittenComment[]): WrittenSummary[] {
  return written.filter(
    (comment): comment is WrittenSummary =>
      comment.mark.kind === "summary" && comment.kind === "general" && parseCommentRef(comment.ref).inConversation,
  );
}

export function isOwnComment(text: string): boolean {
  return readCommentMarker(text) !== undefined;
}

export function reviewedCommits(reviewed: ReviewedChange): ReviewedCommits {
  return { fromSha: reviewed.fromSha, incremental: reviewed.scope.kind === "incremental" };
}

export function configNotice(source: ConfigSource): ConfigNotice | undefined {
  if (source.from === "change") return { kind: "from_change", targetSha: source.targetSha };

  return source.changed ? { kind: "not_in_force", targetSha: source.targetSha } : undefined;
}

export function reportBasis(change: ReportBasis, reviewed: ReviewedChange): ReportBasis {
  const { baseSha, headSha, promptVersion, mergeRequest } = change;

  return {
    baseSha,
    headSha,
    changedFiles: reviewed.changedFiles,
    skippedFiles: reviewed.skippedFiles,
    promptVersion,
    ...(mergeRequest === undefined ? {} : { mergeRequest }),
    scope: reviewed.scope,
  };
}

export function emptyReport(basis: ReportBasis): ReviewResult {
  return {
    ...reportHead(basis),
    findings: [],
    partial: false,
    parts: [],
    notReviewed: [],
    usage: [],
    toolCalls: 0,
    judgeToolCalls: 0,
  };
}

export function reviewReport(basis: ReportBasis, outcome: ReviewOutcome): ReviewResult {
  const { review, consolidated, judged, findings, commentWrite, skills, judgeClient } = outcome;
  const commentPlan = commentWrite?.plan ?? outcome.commentPlan;

  const partialReason = review.partialReason ?? judged?.partialReason;
  const judgeUsage = combinedJudgeUsage(judged?.usage, consolidated.usage, judgeClient);

  return {
    ...reportHead(basis),
    findings: commentPlan?.findings ?? findings,
    ...(commentPlan === undefined ? {} : { commentPlan }),
    ...(commentWrite === undefined ? {} : { unwritten: commentWrite.failures }),
    dropped: consolidated.candidates.dropped,
    clipped: consolidated.candidates.clipped,
    partial: partialReason !== undefined || review.notReviewed.length > 0,
    ...(partialReason === undefined ? {} : { partialReason }),
    ...(review.partialReason === undefined ? {} : { reviewerPartialReason: review.partialReason }),
    ...(judged?.partialReason === undefined ? {} : { judgePartialReason: judged.partialReason }),
    parts: review.parts,
    notReviewed: review.notReviewed,
    ...(review.completed ? {} : { failure: review.error ?? "no structured result" }),
    usage: judgeUsage === undefined ? [review.usage] : [review.usage, judgeUsage],
    toolCalls: review.toolCalls,
    judgeToolCalls: judged?.toolCalls ?? 0,
    ...(skills.uses.length === 0 && skills.skipped.length === 0 && skills.unlisted.length === 0 ? {} : { skills }),
  };
}

function combinedJudgeUsage(
  judged: UsageEntry | undefined,
  consolidation: readonly CallUsage[],
  client: ReviewOutcome["judgeClient"],
): UsageEntry | undefined {
  if (consolidation.length === 0) return judged;

  const added = new UsageTally(consolidation).totals;

  if (judged === undefined) return usageEntry("judge", client.provider, client.model, added);

  const cacheRead = (judged.cache_read_tokens ?? 0) + (added.cacheReadTokens ?? 0);
  const cacheWrite = (judged.cache_write_tokens ?? 0) + (added.cacheWriteTokens ?? 0);

  return {
    ...judged,
    calls: judged.calls + added.calls,
    input_tokens: judged.input_tokens + added.inputTokens,
    output_tokens: judged.output_tokens + added.outputTokens,
    ...(judged.cache_read_tokens !== undefined || added.cacheReadTokens !== undefined
      ? { cache_read_tokens: cacheRead }
      : {}),
    ...(judged.cache_write_tokens !== undefined || added.cacheWriteTokens !== undefined
      ? { cache_write_tokens: cacheWrite }
      : {}),
  };
}

function reportHead(basis: ReportBasis): ReportHead {
  const { baseSha, headSha, changedFiles, skippedFiles, promptVersion, mergeRequest } = basis;

  return {
    baseSha,
    headSha,
    changedFiles,
    skippedFiles,
    dropped: {},
    clipped: 0,
    promptVersion,
    scope: basis.scope ?? ReviewReport.WHOLE_CHANGE,
    ...(mergeRequest === undefined ? {} : { mergeRequest }),
  };
}
