import type { ChangedFile } from "../../../capability/git/types/git.ts";

/**
 * How the diff of a group stands to the two limits of grouping.
 *
 * - `within_budget`: the group's diff fits the budget. Every group of more than one file is this.
 * - `over_budget`: one file whose diff alone is longer than the budget, so it has a group of its own. Its diff still
 *   fits the reviewer's input limit.
 * - `over_limit`: one file whose diff alone is longer than the reviewer's input limit too. The reviewer's input does
 *   not hold all of it: the part past the limit has to be read some other way, and what is still not read leaves the
 *   file not reviewed and the review partial.
 */
export type GroupFit = "within_budget" | "over_budget" | "over_limit";

/**
 * One group of a diff, to be reviewed in a session of its own. `files` are in folder order; `patch` holds every
 * section of those files and nothing else, in the order of the diff, so a group of all the files of a diff has the
 * diff's own patch. `chars` is the length of the sections of its files.
 */
export interface DiffGroup {
  readonly files: readonly ChangedFile[];
  readonly patch: string;
  readonly chars: number;
  readonly fit: GroupFit;
}

/**
 * A diff in groups: the code groups, then the test groups, each list in folder order. Every changed file of the diff
 * is in exactly one group, and a list is empty when the diff has no file of its kind.
 */
export interface DiffGroups {
  readonly code: readonly DiffGroup[];
  readonly tests: readonly DiffGroup[];
}

/**
 * The two sizes grouping works with, in characters of the diff. A group is filled up to `budgetChars`; a file whose
 * diff alone is longer than `limitChars`, the reviewer's input limit, is marked `over_limit`.
 */
export interface GroupLimits {
  readonly budgetChars: number;
  readonly limitChars: number;
}

/**
 * The unit of grouping: one path of the diff with every changed file that has it and the length of all its patch
 * sections. A path is never split between two groups.
 */
export interface GroupUnit {
  readonly path: string;
  readonly files: readonly ChangedFile[];
  readonly chars: number;
}
