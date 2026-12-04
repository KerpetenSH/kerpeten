import type { ChangedFile } from "../../../capability/git/types/git.ts";

export type SkipRule = "lockfile" | "minified" | "snapshot" | "generated" | "binary" | "ignore";

export type MechanicalRuleName = Exclude<SkipRule, "binary" | "ignore">;

/**
 * A changed file a review leaves out, by its new path when it was renamed and its old path when it was deleted; only
 * the rule `ignore` has a `pattern`.
 */
export interface SkippedFile {
  readonly path: string;
  readonly rule: SkipRule;
  readonly pattern?: string;
}

/** A built-in rule with its globs, matched case-sensitively against paths from the repository root. */
export interface MechanicalRule {
  readonly rule: MechanicalRuleName;
  readonly patterns: readonly string[];
}

/**
 * The glob lists of a project: `ignore` adds to the built-in rules, and a file that matches `include` is always
 * reviewed.
 */
export interface ChangeFilterLists {
  readonly ignore: readonly string[];
  readonly include: readonly string[];
}

export interface FilteredChange {
  readonly files: readonly ChangedFile[];
  readonly patch: string;
  readonly skipped: readonly SkippedFile[];
}
