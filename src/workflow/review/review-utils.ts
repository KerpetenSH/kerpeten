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

/**
 * Whether the judge could not judge any finding of a review that has findings: every one carries a judge error. Such
 * a review checked none of what it found, so a review that is to write plans and writes no comment from it.
 */
export function judgedNothing(findings: readonly JudgedFinding[]): boolean {
  return findings.length > 0 && findings.every((finding) => "judge_error" in finding);
}

/**
 * The error that ends a review of merge request `number` for a failed read from its platform, with the flag before
 * the message. What the user can put right is a wrong input and ends the command with 2: a platform that cannot be
 * told, a tool that is missing or not signed in, a merge request or a repository that is not found. A read the
 * platform failed at, such as a server error or an answer that cannot be read, stays a platform error and ends it
 * with 1. Any other error is given back as it is.
 */
export function mergeRequestReadError(number: number, error: unknown): unknown {
  if (!(error instanceof PlatformError) && !(error instanceof PlatformChoiceError)) return error;

  const message = `--mr ${number}: ${error.message}`;

  if (error instanceof PlatformError && error.kind === "failed") return new PlatformError("failed", message);

  return new ReviewInputError(message);
}

/**
 * The summary comments of Kerpeten that are on the merge request: the general comments of its conversation that end
 * with the summary's marker, in the order they were read. Any other comment with that marker is somebody's copy: the
 * body of a review or a comment on lines on GitHub, a note in the diff on GitLab, where the ref of a note does not
 * tell the two apart and the kind of the comment does. The flow step that reads the last reviewed commit and the one
 * that writes the summary both take them from here, so one rule says what a summary comment is.
 */
export function summaryComments(written: readonly WrittenComment[]): WrittenSummary[] {
  return written.filter(
    (comment): comment is WrittenSummary =>
      comment.mark.kind === "summary" && comment.kind === "general" && parseCommentRef(comment.ref).inConversation,
  );
}

/**
 * Whether `text` is a comment Kerpeten wrote: it ends with a hidden marker of Kerpeten, of a finding or of the
 * summary. The author plays no part. The writer of a platform asks this to tell the review's own comments from those
 * of a person.
 */
export function isOwnComment(text: string): boolean {
  return readCommentMarker(text) !== undefined;
}

/** The commits the run reviewed, as the summary comment tells them: from which commit, and whether incrementally. */
export function reviewedCommits(reviewed: ReviewedChange): ReviewedCommits {
  return { fromSha: reviewed.fromSha, incremental: reviewed.scope.kind === "incremental" };
}

/**
 * What the summary comment says about the `.kerpeten.yml` of the change, by where the configuration of the review came
 * from: nothing when the review used the file of the base commit and the change holds the same settings.
 */
export function configNotice(source: ConfigSource): ConfigNotice | undefined {
  if (source.from === "change") return { kind: "from_change", targetSha: source.targetSha };

  return source.changed ? { kind: "not_in_force", targetSha: source.targetSha } : undefined;
}

/**
 * The basis of the report of a run that reviews the part `reviewed` of `change`: with its scope, and with the
 * reviewed and the skipped files of that part.
 */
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
