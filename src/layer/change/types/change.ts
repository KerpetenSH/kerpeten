import type { ChangedFile } from "../../../capability/git/types/git.ts";

/**
 * Why a changed file is left out of a review. `lockfile`, `minified`, `snapshot` and `generated` are the built-in
 * rules for files a tool writes, `binary` is a file git calls binary, and `ignore` is a glob of the project's
 * `ignore` list.
 */
export type SkipRule = "lockfile" | "minified" | "snapshot" | "generated" | "binary" | "ignore";

/** A built-in rule that has globs: every rule but `binary`, which git decides, and `ignore`, which the project writes. */
export type MechanicalRuleName = Exclude<SkipRule, "binary" | "ignore">;

/**
 * A changed file that a review leaves out, by the path the diff gives it: the new path of a renamed file, the old
 * path of a deleted one. `pattern` is the glob of the project's `ignore` list that matched; only the rule `ignore`
 * has one.
 */
export interface SkippedFile {
  readonly path: string;
  readonly rule: SkipRule;
  readonly pattern?: string;
}

/** A built-in rule with its globs: paths relative to the repository root, case-sensitive. */
export interface MechanicalRule {
  readonly rule: MechanicalRuleName;
  readonly patterns: readonly string[];
}

/**
 * The two glob lists of a project. `ignore` adds to the built-in rules. A file that matches `include` is reviewed
 * whatever else matches it.
 */
export interface ChangeFilterLists {
  readonly ignore: readonly string[];
  readonly include: readonly string[];
}

/**
 * A diff after the mechanical files are taken out: the files that are reviewed, the patch of those files alone, and
 * the files that were left out, sorted by path, each with its rule.
 */
export interface FilteredChange {
  readonly files: readonly ChangedFile[];
  readonly patch: string;
  readonly skipped: readonly SkippedFile[];
}
