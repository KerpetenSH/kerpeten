import { type CallUsage, flow, fragment, UsageTally } from "@kerpetensh/harness-kit";
import { extraReviews } from "../../capability/config/config-utils.ts";
import { PlatformChoiceError } from "../../capability/platform/PlatformChoiceError.ts";
import { PlatformError } from "../../capability/platform/PlatformError.ts";
import { parseCommentRef } from "../../capability/platform/platform-utils.ts";
import type { PlatformComment } from "../../capability/platform/types/platform.ts";
import type { GuideOutcome } from "../../harnesses/guide/types/guide.ts";
import { usageEntry } from "../../harnesses/harnesses-utils.ts";
import type { JudgeError, JudgeStepOptions } from "../../harnesses/judge/types/judge.ts";
import { ReviewInputError } from "../../harnesses/review/ReviewInputError.ts";
import type {
  Candidates,
  ChangeInput,
  DropReason,
  JudgedFinding,
  ReviewComment,
  ReviewerStage,
} from "../../harnesses/review/types/review.ts";
import type { UsageEntry } from "../../harnesses/types/harnesses.ts";
import { CommentMarker } from "../../layer/comment/CommentMarker.ts";
import { CommentTexts } from "../../layer/comment/CommentTexts.ts";
import { CommentWords } from "../../layer/comment/CommentWords.ts";
import { readCommentMarker } from "../../layer/comment/comment-utils.ts";
import type {
  ConfigNotice,
  ExtraReviewReport,
  ReviewedCommits,
  WrittenComment,
  WrittenGuide,
  WrittenSummary,
} from "../../layer/comment/types/comment.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { ReviewReport } from "./ReviewReport.ts";
import { CandidateStep } from "./step/CandidateStep.ts";
import { ChangeStep } from "./step/ChangeStep.ts";
import { CommentPlanStep } from "./step/CommentPlanStep.ts";
import { CommentWriteStep } from "./step/CommentWriteStep.ts";
import { ConsolidateStep } from "./step/ConsolidateStep.ts";
import { ExtraDuplicateStep } from "./step/ExtraDuplicateStep.ts";
import { ExtraJudgeStep } from "./step/ExtraJudgeStep.ts";
import { ExtraReviewerStep } from "./step/ExtraReviewerStep.ts";
import { GuideStep } from "./step/GuideStep.ts";
import { JudgeStep } from "./step/JudgeStep.ts";
import { KnownMemoryStep } from "./step/KnownMemoryStep.ts";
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
  ExtraPipelineNeeds,
  ExtraReviewRun,
  JudgeStepOptionNeeds,
  OwnLineComment,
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
  ThumbedComment,
} from "./types/review-workflow.ts";

const COMMENT_TITLE = /^\*\*(.+)\*\*$/;

const REPLY_SEPARATOR = " / ";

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

/** Runs each extra review after the normal one: whatever fails in it is part of its report and stops nothing else. */
export function extraReviewPipeline() {
  return fragment<ExtraPipelineNeeds, ReviewResult>("extra-reviews")
    .forEach("extra review", {
      items: (state) => extraReviews(state.config),
      concurrency: 1,
      body: (branch) =>
        branch.try(
          "its reviewer",
          (step) =>
            step.step(ExtraReviewerStep).step(CandidateStep, {
              input: ({ item, stage, thumbsDowns, memory, log }) => ({
                review: stage,
                thumbsDowns,
                memory,
                log: log.child({ extra_review: item.name }),
              }),
              as: "filtered",
            }),
          {
            catch: (error, { item, log }) => {
              log.warn("extra review failed", { extra_review: item.name, error: errorMessage(error) });

              return { failure: errorMessage(error) };
            },
          },
        ),
      collect: ({ item, stage, filtered, failure }): ExtraReviewRun => ({
        review: item,
        stage,
        candidates: filtered?.candidates,
        known: filtered?.known,
        error: failure,
      }),
      as: "extraRuns",
    })
    .step(ExtraJudgeStep)
    .step(ExtraDuplicateStep);
}

export function reviewFlow() {
  return flow<ReviewInput, ReviewResult>()
    .step(ChangeStep)
    .whenHas("mergeRequest", (branch) => branch.step(WrittenCommentStep))
    .step(ReviewScopeStep)
    .whenHas("mergeRequest", (branch) => branch.step(KnownMemoryStep))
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
      "extra reviews on",
      (state) =>
        extraReviews(state.config).length > 0 && state.review.completed && state.plan?.adapter.failure === undefined,
      (branch) => branch.use(extraReviewPipeline(), { as: "extras" }),
    )
    .when(
      "guide on",
      (state) => state.config.guide.enabled,
      (branch) => branch.step(GuideStep),
    )
    .whenHas(["mergeRequest", "written"], (branch) => branch.use(commentPipeline()))
    .step(SkillReportStep)
    .finish((state) => reviewReport(reportBasis(state.change, state.reviewed), state));
}

/** What the reviewer of `part`, counted from 1, was given about the change. */
export function partInput(review: ReviewerStage, part: number): ChangeInput {
  const input = review.inputs[part - 1];

  if (input === undefined)
    throw new Error(`a finding comes from part ${part}, which the reviewer flow step did not run`);

  return input;
}

export function judgeStepOptions(needs: JudgeStepOptionNeeds): JudgeStepOptions {
  const { config, judgeWindow, llm, log, mcpTools, now, stop } = needs;
  const { max_judge_parallel, max_judge_tool_calls, max_judge_duration_minutes } = config.limits;

  return {
    llm,
    limits: {
      parallel: max_judge_parallel,
      ...(max_judge_tool_calls === undefined ? {} : { maxToolCalls: max_judge_tool_calls }),
      durationMinutes: max_judge_duration_minutes,
    },
    now,
    log,
    ...(stop === undefined ? {} : { stop }),
    contextWindow: judgeWindow,
    ...(mcpTools.length === 0 ? {} : { tools: mcpTools }),
  };
}

/** `unjudged` is why the judge left the first finding without a verdict that has none. */
export function extraReviewReport(run: ExtraReviewRun, unjudged: JudgeError | undefined): ExtraReviewReport {
  const { stage, error, review } = run;
  const judge = unjudged === undefined ? {} : { judgeReason: unjudged.reason };
  const { name } = review;

  if (stage === undefined || error !== undefined)
    return { name, status: "failed", reviewerReason: "harness_error", ...(error === undefined ? {} : { error }) };

  const reviewerReason = stage.partialReason ?? stage.notReviewed[0]?.reason;
  const stopped = stage.parts.find((part) => part.status === "failed" || part.status === "not_started")?.reason;
  const detail = stage.error ?? stopped;
  const why = detail === undefined ? {} : { error: detail };

  if (!stage.completed) return { name, status: "failed", reviewerReason: reviewerReason ?? "model_error", ...why };

  if (reviewerReason === undefined && unjudged === undefined) return { name, status: "completed" };

  return { name, status: "partial", ...(reviewerReason === undefined ? {} : { reviewerReason }), ...judge, ...why };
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

/**
 * The comments the reviewer is given: Kerpeten's summary and guide comments are left out, and a comment of Kerpeten,
 * known by its marker alone, loses the marker and the thumbs-down note.
 */
export function reviewComments(comments: readonly PlatformComment[]): ReviewComment[] {
  return comments.flatMap((comment) => {
    const marker = readCommentMarker(comment.body);

    if (marker?.mark.kind === "summary" || marker?.mark.kind === "guide") return [];

    const { id, author, file, lines, side, commit, replyTo, createdAt } = comment;

    return [
      {
        id,
        own: marker !== undefined,
        author,
        text: marker === undefined ? comment.body : ownCommentText(comment.body),
        file,
        lines: lines === null ? null : { from: lines.start, to: lines.end },
        oldSide: side === "old",
        commit,
        replyTo,
        createdAt,
      },
    ];
  });
}

/** The line comments of Kerpeten with a finding, known by their marker alone. */
export function ownLineComments(comments: readonly PlatformComment[]): OwnLineComment[] {
  return comments.flatMap((comment) => {
    const mark = readCommentMarker(comment.body)?.mark;

    return comment.kind === "line" && mark?.kind === "finding" ? [{ comment, mark }] : [];
  });
}

/** The title of the finding in a line comment of Kerpeten, and what people answered to it. */
export function findingThread(
  comment: PlatformComment,
  comments: readonly PlatformComment[],
): Pick<ThumbedComment, "title" | "reason"> {
  const replies = comments
    .filter((reply) => reply.replyTo === comment.id && readCommentMarker(reply.body) === undefined)
    .map((reply) => reply.body.trim())
    .filter((body) => body !== "");

  const title = comment.body
    .split("\n")
    .map((line) => COMMENT_TITLE.exec(line.trim())?.[1])
    .find((found) => found !== undefined);

  return {
    title: title ?? CommentWords.ENGLISH.untitled,
    ...(replies.length === 0 ? {} : { reason: replies.join(REPLY_SEPARATOR) }),
  };
}

function ownCommentText(body: string): string {
  const lines = body.split(CommentMarker.LINE_END);
  const marker = lines.findLastIndex((line) => line.trim() !== "");
  const text = lines.slice(0, marker).join("\n").trimEnd();

  if (!text.endsWith(CommentTexts.THUMBS_DOWN_NOTE)) return text;

  const shown = text.slice(0, -CommentTexts.THUMBS_DOWN_NOTE.length).trimEnd();

  return shown.endsWith(CommentTexts.RULE) ? shown.slice(0, -CommentTexts.RULE.length).trimEnd() : shown;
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
  const { review, consolidated, judged, findings, commentWrite, skills, judgeClient, extras } = outcome;
  const commentPlan = commentWrite?.plan ?? outcome.commentPlan;
  const extraReports = extras?.extraReviews.reviews.map((extra) => extra.report);
  const extraStages = (extras?.extraRuns ?? []).flatMap((run) => (run.stage === undefined ? [] : [run.stage]));
  const extraCandidates = (extras?.extraRuns ?? []).flatMap((run) => run.candidates ?? []);
  const filtered = [consolidated.candidates, ...extraCandidates];
  const extraJudgeUsage = combinedJudgeUsage(extras?.extraJudged?.usage, extras?.duplicateUsage ?? [], judgeClient);

  const partialReason = review.partialReason ?? judged?.partialReason;
  const judgeUsage = combinedJudgeUsage(judged?.usage, consolidated.usage, judgeClient);

  return {
    ...reportHead(basis),
    findings: commentPlan?.findings ?? [...findings, ...(outcome.known ?? []), ...(extras?.extraFindings ?? [])],
    ...(commentPlan === undefined ? {} : { commentPlan }),
    ...(outcome.thumbsDowns?.problem === undefined ? {} : { thumbsDownsUnread: outcome.thumbsDowns.problem }),
    ...(outcome.memory?.problem === undefined ? {} : { memoryProblem: outcome.memory.problem }),
    ...(commentWrite === undefined ? {} : { unwritten: commentWrite.failures }),
    dropped: droppedTotals(filtered.map((candidates) => candidates.dropped)),
    clipped: filtered.reduce((total, candidates) => total + candidates.clipped, 0),
    partial:
      partialReason !== undefined ||
      review.notReviewed.length > 0 ||
      (extraReports ?? []).some((report) => report.status !== "completed"),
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
      ...extraStages.map((stage) => stage.usage),
      ...(extraJudgeUsage === undefined ? [] : [extraJudgeUsage]),
    ],
    toolCalls: extraStages.reduce((total, stage) => total + stage.toolCalls, review.toolCalls),
    judgeToolCalls: (judged?.toolCalls ?? 0) + (extras?.extraJudged?.toolCalls ?? 0),
    ...(extraReports === undefined ? {} : { extraReviews: extraReports }),
    ...(reportsSkills(skills) ? { skills } : {}),
    ...(outcome.guide === undefined ? {} : { guide: reportedGuide(outcome.guide, commentWrite?.guideRef) }),
  };
}

function droppedTotals(parts: readonly Candidates["dropped"][]): Candidates["dropped"] {
  const totals: Partial<Record<DropReason, number>> = {};

  for (const part of parts) {
    for (const [reason, count] of Object.entries(part) as [DropReason, number][]) {
      totals[reason] = (totals[reason] ?? 0) + count;
    }
  }

  return totals;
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
