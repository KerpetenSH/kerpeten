import type { ExtraJudgeOutput } from "../../judge/types/judge.ts";
import type { CandidateFinding, JudgeErrorFields } from "./review.ts";

/** Says which extra review a finding is of; a finding of the normal review has no such field. */
export interface ExtraReviewFlag {
  readonly extra_review: string;
}

export interface ValidExtraFields extends Pick<ExtraJudgeOutput, "rationale"> {
  readonly verdict: Extract<ExtraJudgeOutput["verdict"], "valid">;
  readonly action: "inline";
}

export interface NotValidExtraFields extends Pick<ExtraJudgeOutput, "rationale"> {
  readonly verdict: Extract<ExtraJudgeOutput["verdict"], "not_valid">;
  readonly action: "stored";
}

/** It has no score and no priority: the verdict alone says whether it is written. */
export type JudgedExtraFinding = CandidateFinding &
  ExtraReviewFlag &
  (ValidExtraFields | NotValidExtraFields | JudgeErrorFields);
