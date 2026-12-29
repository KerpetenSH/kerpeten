import type { ClosingRecord } from "../../../api/types/api.generated.ts";
import type { BackendAccess, PostedFinding } from "../../../capability/backend/types/backend.ts";
import type { PlatformKind } from "../../../capability/platform/types/platform.ts";
import type { LineRange } from "../../../layer/comment/types/comment.ts";
import type { Logger } from "../../../log/Logger.ts";

/** `mr` is the one merge request to collect; without it every one the backend still waits for is collected. */
export interface CollectInput {
  readonly mr?: number;
}

/** Run components read its `repo`, `pathEnv`, `platform` and `log` with `@Use(RunKeys.*)`. */
export interface CollectRunInput extends CollectInput {
  readonly repo: string;
  readonly pathEnv: string;
  readonly platform: PlatformKind | undefined;
  readonly log: Logger;
  readonly access: BackendAccess;
}

export type ReadClosing =
  | { readonly kind: "open" }
  | { readonly kind: "ended"; readonly record: ClosingRecord; readonly unmarked: number }
  | { readonly kind: "incomplete"; readonly reason: string };

export interface CollectedMergeRequest {
  readonly mr: number;
  readonly outcome: "open" | "sent" | "failed";
  readonly text: string;
}

export interface CollectResult {
  readonly collected: readonly CollectedMergeRequest[];
}

/** Where a finding was written: the lines in its file at the commit. */
export interface WrittenPlace extends LineRange {
  readonly file: string;
  readonly sha: string;
}

/** `posted` are the findings the backend knows of; it does not have them for a merge request it is not waiting for. */
export interface ClosingRequest {
  readonly mr: number;
  readonly posted: readonly PostedFinding[];
}
