import type { JudgeOutput } from "../../../src/harnesses/judge/types/judge.ts";
import type { ConsolidateOutput } from "../../../src/harnesses/review/types/consolidate.ts";
import type { ReviewerFinding } from "../../../src/harnesses/review/types/review.ts";
import type { LogFields } from "../../../src/log/types/log.ts";

export interface CapturedLine {
  level: string;
  message: string;
  fields: LogFields;
}

export interface FakeJudgeAnswer {
  readonly name: string;
  readonly labels?: JudgeOutput | undefined;
  readonly error?: string;
  readonly stepError?: string;
  readonly throws?: boolean;
  readonly throwsAfterUsage?: boolean;
  readonly delayMs?: number;
  readonly inputTokens?: number;
  readonly steps?: number;
  readonly toolCalls?: number;
  /** The notebook key the labels are written under; left out, it is the key the finding's message names. */
  readonly key?: string;
  readonly onRun?: () => void;
}

export type ConsolidateHandler = (context: string) => ConsolidateOutput;

export interface FakeReviewerAnswer {
  readonly findings?: readonly ReviewerFinding[] | undefined;
  readonly error?: string;
  readonly throws?: boolean;
  readonly delayMs?: number;
  readonly inputTokens?: number;
  readonly reads?: readonly FakeRead[];
  readonly onRun?: () => void;
}

export interface FakeRead {
  readonly path: string;
  readonly start_line?: number;
  readonly end_line?: number;
}

/** The messages a session is given, joined, and the notes about what was cut in them. */
export interface SessionInputText {
  readonly text: string;
  readonly notes: readonly string[];
}
