import type { ChangedFile } from "../../../capability/git/types/git.ts";

/**
 * `over_budget` is one file whose diff alone is longer than the budget; `over_limit` is one file whose diff is longer
 * than the reviewer's input limit too.
 */
export type GroupFit = "within_budget" | "over_budget" | "over_limit";

export interface DiffGroup {
  readonly files: readonly ChangedFile[];
  readonly patch: string;
  readonly chars: number;
  readonly fit: GroupFit;
}

export interface DiffGroups {
  readonly code: readonly DiffGroup[];
  readonly tests: readonly DiffGroup[];
}

export interface GroupLimits {
  readonly budgetChars: number;
  readonly limitChars: number;
}

export interface GroupUnit {
  readonly path: string;
  readonly files: readonly ChangedFile[];
  readonly chars: number;
}
