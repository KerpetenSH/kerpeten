import { PlatformChoiceError } from "../../capability/platform/PlatformChoiceError.ts";
import { PlatformError } from "../../capability/platform/PlatformError.ts";
import { parseCommentRef } from "../../capability/platform/platform-utils.ts";
import { ReviewInputError } from "../../harnesses/review/ReviewInputError.ts";
import type { JudgedFinding } from "../../harnesses/review/types/review.ts";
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

/** Whether a review that has findings got none of them judged: every one carries a judge error. */
export function judgedNothing(findings: readonly JudgedFinding[]): boolean {
  return findings.length > 0 && findings.every((finding) => "judge_error" in finding);
}

/**
 * A failed read of merge request `number` becomes a wrong input when the user can put it right and stays a platform
 * error otherwise; any other error is given back as it is.
 */
export function mergeRequestReadError(number: number, error: unknown): unknown {
  if (!(error instanceof PlatformError) && !(error instanceof PlatformChoiceError)) return error;

  const message = `--mr ${number}: ${error.message}`;

  if (error instanceof PlatformError && error.kind === "failed") return new PlatformError("failed", message);

  return new ReviewInputError(message);
}

/**
 * The summary comments of Kerpeten: general comments of the conversation that end with the summary's marker, in read
 * order; any other comment with that marker is somebody's copy.
 */
export function summaryComments(written: readonly WrittenComment[]): WrittenSummary[] {
  return written.filter(
    (comment): comment is WrittenSummary =>
      comment.mark.kind === "summary" && comment.kind === "general" && parseCommentRef(comment.ref).inConversation,
  );
}

/** Whether `text` ends with a hidden marker of Kerpeten; the author plays no part. */
export function isOwnComment(text: string): boolean {
  return readCommentMarker(text) !== undefined;
}

export function reviewedCommits(reviewed: ReviewedChange): ReviewedCommits {
  return { fromSha: reviewed.fromSha, incremental: reviewed.scope.kind === "incremental" };
}

/** `undefined` when the review used the file of the base commit and the change holds the same settings. */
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
  const { review, candidates, judged, findings, commentWrite, skills } = outcome;
  const commentPlan = commentWrite?.plan ?? outcome.commentPlan;

  const partialReason = review.partialReason ?? judged?.partialReason;

  return {
    ...reportHead(basis),
    findings: commentPlan?.findings ?? findings,
    ...(commentPlan === undefined ? {} : { commentPlan }),
    ...(commentWrite === undefined ? {} : { unwritten: commentWrite.failures }),
    dropped: candidates.dropped,
    clipped: candidates.clipped,
    partial: partialReason !== undefined || review.notReviewed.length > 0,
    ...(partialReason === undefined ? {} : { partialReason }),
    ...(review.partialReason === undefined ? {} : { reviewerPartialReason: review.partialReason }),
    ...(judged?.partialReason === undefined ? {} : { judgePartialReason: judged.partialReason }),
    parts: review.parts,
    notReviewed: review.notReviewed,
    ...(review.completed ? {} : { failure: review.error ?? "no structured result" }),
    usage: judged === undefined ? [review.usage] : [review.usage, judged.usage],
    toolCalls: review.toolCalls,
    judgeToolCalls: judged?.toolCalls ?? 0,
    ...(skills.uses.length === 0 && skills.skipped.length === 0 && skills.unlisted.length === 0 ? {} : { skills }),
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
