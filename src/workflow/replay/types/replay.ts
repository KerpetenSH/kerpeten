import type { RunRecord } from "../../../api/types/api.generated.ts";
import type { BackendAccess } from "../../../capability/backend/types/backend.ts";
import type { PlatformKind } from "../../../capability/platform/types/platform.ts";
import type { CommentPlan, WrittenComment } from "../../../layer/comment/types/comment.ts";
import type { Logger } from "../../../log/Logger.ts";
import type {
  CommentPublication,
  CommentWrite,
  ReviewedMergeRequest,
  ReviewTarget,
} from "../../review/types/review-workflow.ts";

export interface ReplayInput {
  readonly run: string;
  readonly mr: number;
  readonly dryRun: boolean;
}

export interface ReplayRunNeeds {
  readonly run: string;
  readonly access: BackendAccess;
  readonly log: Logger;
}

/** Run components read its `repo`, `pathEnv`, `platform` and `log` with `@Use(RunKeys.*)`. */
export interface ReplayRunInput {
  readonly repo: string;
  readonly pathEnv: string;
  readonly platform: PlatformKind | undefined;
  readonly log: Logger;
  readonly dryRun: boolean;
  readonly record: RunRecord;
  readonly target: ReviewTarget;
}

export interface ReplayPlanNeeds extends ReplayRunInput {
  readonly mergeRequest: ReviewedMergeRequest;
  readonly written?: readonly WrittenComment[] | undefined;
}

export interface ReplayWriteNeeds extends ReplayPlanNeeds {
  readonly startedAt: number;
  readonly commentPlan: CommentPlan;
  readonly basis: CommentPublication["basis"];
}

/** `write` is missing for a dry run. */
export interface ReplayResult {
  readonly plan: CommentPlan;
  readonly mergeRequest: ReviewedMergeRequest;
  readonly write?: CommentWrite | undefined;
}

export interface ReplayPrintNeeds extends ReplayResult {
  readonly record: RunRecord;
}
