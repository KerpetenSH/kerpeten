import type { ChangedFile } from "../../../capability/git/types/git.ts";

export type SkipRule = "lockfile" | "minified" | "snapshot" | "generated" | "binary" | "ignore";

export type MechanicalRuleName = Exclude<SkipRule, "binary" | "ignore">;

export interface SkippedFile {
  readonly path: string;
  readonly rule: SkipRule;
  readonly pattern?: string;
}

export interface MechanicalRule {
  readonly rule: MechanicalRuleName;
  readonly patterns: readonly string[];
}

/** `ignore` adds to the built-in rules, and a file that matches `include` is always reviewed. */
export interface ChangeFilterLists {
  readonly ignore: readonly string[];
  readonly include: readonly string[];
}

export interface FilteredChange {
  readonly files: readonly ChangedFile[];
  readonly patch: string;
  readonly skipped: readonly SkippedFile[];
}
