import type {
  ReportBasis,
  ReportHead,
  ReviewedChange,
  ReviewOutcome,
  ReviewResult,
  ReviewScope,
} from "./types/review-workflow.ts";

export class ReviewReport {
  private static readonly WHOLE_CHANGE: ReviewScope = { kind: "full" };

  /**
   * The basis of the report of a run that reviews the part `reviewed` of `change`: with its scope, and with the
   * reviewed and the skipped files of that part.
   */
  public static basis(change: ReportBasis, reviewed: ReviewedChange): ReportBasis {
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

  public static empty(basis: ReportBasis): ReviewResult {
    return {
      ...ReviewReport.head(basis),
      findings: [],
      partial: false,
      parts: [],
      notReviewed: [],
      usage: [],
      toolCalls: 0,
      judgeToolCalls: 0,
    };
  }

  public static of(basis: ReportBasis, outcome: ReviewOutcome): ReviewResult {
    const { review, candidates, judged, findings, commentWrite } = outcome;
    const commentPlan = commentWrite?.plan ?? outcome.commentPlan;

    const partialReason = review.partialReason ?? judged?.partialReason;

    return {
      ...ReviewReport.head(basis),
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
    };
  }

  private static head(basis: ReportBasis): ReportHead {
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
}
