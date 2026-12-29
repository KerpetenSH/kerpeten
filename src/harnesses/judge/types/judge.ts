import type { Assignment, HarnessLogger, PartialReason, ToolClass } from "@kerpetensh/harness-kit";
import type { z } from "zod";
import type { ExtraReview } from "../../../capability/config/types/config.ts";
import type {
  ChangeHead,
  ChangeInput,
  ChangeSplit,
  DiscussedFinding,
  JudgedFinding,
  ReviewerFinding,
} from "../../review/types/review.ts";
import type { Deadlines, ProviderLlm, UsageEntry } from "../../types/harnesses.ts";
import type { extraJudgeOutput } from "../schemas/extra-judge-output-schema.ts";
import type { judgeOutput } from "../schemas/judge-output-schema.ts";

export interface AuditRequest {
  readonly findings: readonly JudgedFinding[];
  readonly change: string;
  readonly llm: ProviderLlm;
  readonly log: HarnessLogger;
  readonly timeoutMs: number;
  readonly outcomes: readonly JudgeOutcome[];
}

export interface AuditResult {
  readonly findings: readonly JudgedFinding[];
  readonly auditUsage?: UsageEntry;
}

export type JudgeOutput = z.infer<typeof judgeOutput>;

export type ExtraJudgeOutput = z.infer<typeof extraJudgeOutput>;

/** What the pool reads of the labels of either judge, for its log. */
export interface LoggedLabels {
  readonly verdict: string;
  readonly impact?: string;
  readonly trigger?: string;
  readonly origin?: string;
}

/** `change` is what the reviewer of the finding's part was given about the change. */
export interface JudgeRequest {
  readonly finding: ReviewerFinding;
  readonly change: ChangeInput;
  readonly extraReview?: ExtraReview;
  readonly commentLanguage: string;
  readonly promptVersion: string;
}

/**
 * What one judge session gets: findings to label one after the other, each with the input about its part. Every
 * finding starts from the start of the session, so the model sees one finding at a time and nothing of the others.
 */
export interface JudgeSessionRequest {
  readonly items: readonly JudgeItem[];
  readonly commentLanguage: string;
  readonly promptVersion: string;
}

/** `extraReview` is there for a finding of that review: the judge is told what it asked for. */
export interface JudgeItem {
  readonly finding: ReviewerFinding;
  readonly change: ChangeInput;
  readonly extraReview?: ExtraReview;
  readonly number?: number;
}

export interface JudgeEntry {
  readonly item: JudgeItem;
  readonly index: number;
}

export interface BuiltJudgeAssignment {
  readonly entry: JudgeEntry;
  readonly key: string;
  readonly assignment: Assignment;
}

/**
 * One finding to label. `key` is the notebook key of its labels; `diffShowsFile` says whether the diff of its part
 * changes its file.
 */
export interface JudgeFindingMessage {
  readonly kind: "finding";
  readonly finding: ReviewerFinding;
  readonly key: string;
  readonly diffShowsFile: boolean;
  readonly known: readonly DiscussedFinding[];
  readonly extraReview?: ExtraReview;
}

/** One message of a judge session: the change, the diff of one part of it, or one finding to label. */
export type JudgeMessage =
  | { readonly kind: "change"; readonly change: ChangeHead; readonly split: ChangeSplit }
  | { readonly kind: "diff"; readonly change: ChangeInput; readonly split: ChangeSplit }
  | JudgeFindingMessage;

export type JudgeErrorReason = PartialReason | "invalid_input" | "harness_error";

export interface JudgeError {
  readonly reason: JudgeErrorReason;
  readonly message: string;
}

export interface JudgeRunCounts {
  readonly partialReason: PartialReason | undefined;
  readonly usage: UsageEntry;
  readonly unknownUsageCalls: number;
  readonly toolCalls: number;
  readonly steps: number;
  readonly promptVersion: string;
  readonly compactions: number;
}

export interface JudgeLabels<Labels = JudgeOutput> {
  readonly completed: true;
  readonly labels: Labels;
}

export interface JudgeFailure {
  readonly completed: false;
  readonly judgeError: JudgeError;
}

export type JudgeRun<Labels = JudgeOutput> = JudgeRunCounts & (JudgeLabels<Labels> | JudgeFailure);

/** What became of one finding of a session; `reached` says whether a session worked on it. */
export interface JudgedItem<Labels = JudgeOutput> {
  readonly outcome: JudgeOutcome<Labels>;
  readonly partialReason: PartialReason | undefined;
  readonly toolCalls: number;
  readonly reached: boolean;
}

/** `items` has an entry for each finding of the request, in its order. */
export interface JudgeSessionRun<Labels = JudgeOutput> extends JudgeRunCounts {
  readonly items: readonly JudgedItem<Labels>[];
}

export interface JudgeContextSpec {
  readonly MAX_TEXT_CHARS: number;
  readonly MAX_EVIDENCE_ITEMS: number;
  readonly MAX_LINE_CHARS: number;
}

/**
 * With `parallel` 1 one session labels every finding, one after the other; with a higher number each finding has a
 * session of its own. `maxToolCalls` holds for each finding.
 */
export interface JudgeStepLimits {
  readonly parallel: number;
  readonly maxToolCalls?: number;
  readonly durationMinutes: number;
}

export interface JudgeStepOptions {
  readonly llm: ProviderLlm;
  readonly limits: JudgeStepLimits;
  readonly now: () => number;
  readonly log: HarnessLogger;
  readonly nonce?: string;
  readonly stop?: () => Error | undefined;
  /** The size of the model's context window in tokens; with it a session that comes close to it is compacted. */
  readonly contextWindow?: number;
  /** Tools for every judge session, offered after the judge's own. */
  readonly tools?: readonly ToolClass[];
}

export interface JudgeStepRequest {
  readonly findings: readonly ReviewerFinding[];
  /** One for each finding, in the order of `findings`. */
  readonly changes: readonly ChangeInput[];
  readonly commentLanguage: string;
  readonly promptVersion: string;
}

export interface ExtraJudgeStepRequest extends JudgeStepRequest {
  /** The extra review of each finding, in the order of `findings`. */
  readonly extraReviews: readonly ExtraReview[];
}

export type FlowStepLimitReason = Extract<PartialReason, "time_budget">;

export interface JudgeVerdict<Labels = JudgeOutput> {
  readonly labels: Labels;
}

export interface JudgeMiss {
  readonly judgeError: JudgeError;
}

export type JudgeOutcome<Labels = JudgeOutput> = JudgeVerdict<Labels> | JudgeMiss;

export interface JudgeSlot<Labels = JudgeOutput> {
  readonly outcome: JudgeOutcome<Labels>;
  readonly limit: FlowStepLimitReason | undefined;
  readonly compactions: number;
}

/** `answer` is what the judge must write for a finding. */
export interface JudgeStepState<Labels = JudgeOutput> {
  readonly answer: z.ZodType<Labels>;
  readonly request: JudgeStepRequest & Partial<Pick<ExtraJudgeStepRequest, "extraReviews">>;
  readonly options: JudgeStepOptions;
  readonly window: Deadlines;
  toolCalls: number;
}

export interface JudgeStepResult<Labels = JudgeOutput> {
  readonly outcomes: readonly JudgeOutcome<Labels>[];
  readonly usage: UsageEntry;
  readonly toolCalls: number;
  readonly unknownUsageCalls: number;
  readonly partialReason: FlowStepLimitReason | undefined;
}
