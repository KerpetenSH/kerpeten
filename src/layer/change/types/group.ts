import type { ChangedFile } from "../../../capability/git/types/git.ts";

/**
 * `over_budget` is one file whose diff alone is longer than the budget; `over_limit` is one file whose diff is longer
 * than the reviewer's input limit too.
 */
export type GroupFit = "within_budget" | "over_budget" | "over_limit";

/** One group of a diff, reviewed in a session of its own; `chars` is the length of the patch sections of its files. */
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

/** The group budget and the reviewer's input limit, in characters of the diff. */
export interface GroupLimits {
  readonly budgetChars: number;
  readonly limitChars: number;
}

/** One path of the diff with all its changed files; a path is never split between two groups. */
export interface GroupUnit {
  readonly path: string;
  readonly files: readonly ChangedFile[];
  readonly chars: number;
}
