import { type CallUsage, flow, fragment, UsageTally } from "@kerpetensh/harness-kit";
import { PlatformChoiceError } from "../../capability/platform/PlatformChoiceError.ts";
import { PlatformError } from "../../capability/platform/PlatformError.ts";
import { parseCommentRef } from "../../capability/platform/platform-utils.ts";
import type { GuideOutcome } from "../../harnesses/guide/types/guide.ts";
import { usageEntry } from "../../harnesses/harnesses-utils.ts";
import { ReviewInputError } from "../../harnesses/review/ReviewInputError.ts";
import type { JudgedFinding } from "../../harnesses/review/types/review.ts";
import type { UsageEntry } from "../../harnesses/types/harnesses.ts";
import { readCommentMarker } from "../../layer/comment/comment-utils.ts";
import type {
  ConfigNotice,
  ReviewedCommits,
  WrittenComment,
  WrittenGuide,
  WrittenSummary,
} from "../../layer/comment/types/comment.ts";
import { ReviewReport } from "./ReviewReport.ts";
import { CandidateStep } from "./step/CandidateStep.ts";
import { ChangeStep } from "./step/ChangeStep.ts";
import { CommentPlanStep } from "./step/CommentPlanStep.ts";
import { CommentWriteStep } from "./step/CommentWriteStep.ts";
import { ConsolidateStep } from "./step/ConsolidateStep.ts";
import { GuideStep } from "./step/GuideStep.ts";
import { JudgeStep } from "./step/JudgeStep.ts";
import { McpToolStep } from "./step/McpToolStep.ts";
import { MergeRequestStep } from "./step/MergeRequestStep.ts";
import { ReviewerStep } from "./step/ReviewerStep.ts";
import { ReviewScopeStep } from "./step/ReviewScopeStep.ts";
import { ReviewTargetStep } from "./step/ReviewTargetStep.ts";
import { ScoreStep } from "./step/ScoreStep.ts";
import { SkillReportStep } from "./step/SkillReportStep.ts";
import { SkillStep } from "./step/SkillStep.ts";
import { WrittenCommentStep } from "./step/WrittenCommentStep.ts";
import type {
  CommentPipelineNeeds,
  ConfigSource,
  ReportBasis,
  ReportedGuide,
  ReportHead,
  ReviewedChange,
  ReviewInput,
  ReviewOutcome,
  ReviewResult,
  ReviewTargetInput,
  ReviewTargetResult,
  SkillReport,
} from "./types/review-workflow.ts";

export function reviewTargetFlow() {
  return flow<ReviewTargetInput, ReviewTargetResult>()
    .step(MergeRequestStep)
    .step(ReviewTargetStep)
    .finish((state) => ({ target: { mergeRequest: state.mergeRequest, ...state.target } }));
}

export function commentPipeline() {
  return fragment<CommentPipelineNeeds, ReviewResult>("comment-pipeline")
    .step(CommentPlanStep)
    .when(
      "publish comments",
      (state) => !state.dryRun,
      (branch) => branch.step(CommentWriteStep),
    );
}

export function reviewFlow() {
  return flow<ReviewInput, ReviewResult>()
    .step(ChangeStep)
    .whenHas("mergeRequest", (branch) => branch.step(WrittenCommentStep))
    .step(ReviewScopeStep)
    .step(SkillStep)
    .step(McpToolStep)
    .step(ReviewerStep)
    .step(CandidateStep)
    .step(ConsolidateStep)
    .when(
      "has kept findings",
      (state) => state.consolidated.candidates.kept.length > 0,
      (branch) => branch.step(JudgeStep),
    )
    .step(ScoreStep)
    .when(
      "guide on",
      (state) => state.config.guide.enabled,
      (branch) => branch.step(GuideStep),
    )
    .whenHas(["mergeRequest", "written"], (branch) => branch.use(commentPipeline()))
    .step(SkillReportStep)
    .finish((state) => reviewReport(reportBasis(state.change, state.reviewed), state));
}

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

export function guideComments(written: readonly WrittenComment[]): WrittenGuide[] {
  return written.filter(
    (comment): comment is WrittenGuide =>
      comment.mark.kind === "guide" && comment.kind === "general" && parseCommentRef(comment.ref).inConversation,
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
    usage: [
      review.usage,
      ...(judgeUsage === undefined ? [] : [judgeUsage]),
      ...(outcome.auditUsage === undefined ? [] : [outcome.auditUsage]),
      ...(outcome.guideUsage === undefined ? [] : [outcome.guideUsage]),
    ],
    toolCalls: review.toolCalls,
    judgeToolCalls: judged?.toolCalls ?? 0,
    ...(reportsSkills(skills) ? { skills } : {}),
    ...(outcome.guide === undefined ? {} : { guide: reportedGuide(outcome.guide, commentWrite?.guideRef) }),
  };
}

function reportedGuide(guide: GuideOutcome, commentRef: string | undefined): ReportedGuide {
  return guide.kind === "guide" && commentRef !== undefined ? { ...guide, commentRef } : guide;
}

function reportsSkills(skills: SkillReport): boolean {
  return [skills.uses, skills.skipped, skills.unlisted, skills.servers].some((list) => list.length > 0);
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
