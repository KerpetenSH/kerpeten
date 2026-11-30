import { Service } from "@asenajs/ioc";
import { isBinary } from "../../capability/git/git-utils.ts";
import { Patch } from "../../capability/git/Patch.ts";
import type { ChangedFile, DiffResult } from "../../capability/git/types/git.ts";
import { MechanicalFiles } from "./MechanicalFiles.ts";
import type { ChangeFilterLists, FilteredChange, SkippedFile } from "./types/change.ts";

/**
 * Takes the mechanical files out of a diff before a review reads it: lockfiles, minified, snapshot and generated
 * files, binary files and the files of the project's `ignore` list. Pure: the same diff and the same lists always
 * give the same result, and nothing outside the program is read.
 *
 * Each changed file is decided by the path the diff gives it, the new path of a renamed file and the old path of a
 * deleted one, in this order:
 *
 * 1. A file that matches a glob of `include` is reviewed, whatever else matches it.
 * 2. A file that matches a built-in glob of `MechanicalFiles` is skipped under the rule of the first such glob.
 * 3. A file git calls binary is skipped as `binary`.
 * 4. A file that matches a glob of `ignore` is skipped as `ignore`, with the first such glob.
 * 5. Every other file is reviewed.
 *
 * A skipped file loses every section it has in the patch, and it is named in the result with its rule, so nothing is
 * left out without a trace. A patch section of a file the diff does not list is refused: it could be neither reviewed
 * nor named.
 */
@Service("kerpeten:change-filter")
export class ChangeFilter {
  public apply(diff: DiffResult, lists: ChangeFilterLists): FilteredChange {
    const patch = new Patch(diff.patch);
    const sections = patch.sections();
    const listed = new Set(diff.files.map((file) => file.path));
    const unlisted = sections.find((section) => !listed.has(section.path));

    if (unlisted !== undefined) {
      throw new Error(`the patch has a section for ${JSON.stringify(unlisted.path)}, which is not a changed file`);
    }

    const binary = new Set(sections.filter((section) => isBinary(section)).map((section) => section.path));
    const files: ChangedFile[] = [];
    const skipped: SkippedFile[] = [];

    for (const file of diff.files) {
      const skip = ChangeFilter.skip(file.path, binary.has(file.path), lists);

      if (skip === undefined) files.push(file);
      else skipped.push(skip);
    }

    const kept = new Set(files.map((file) => file.path));

    return {
      files,
      patch: patch.filter((path) => kept.has(path)),
      skipped: skipped.sort((one, other) => ChangeFilter.byPath(one.path, other.path)),
    };
  }

  private static skip(path: string, binary: boolean, lists: ChangeFilterLists): SkippedFile | undefined {
    if (ChangeFilter.firstMatch(path, lists.include) !== undefined) return undefined;

    for (const { rule, patterns } of MechanicalFiles.RULES) {
      if (ChangeFilter.firstMatch(path, patterns) !== undefined) return { path, rule };
    }

    if (binary) return { path, rule: "binary" };

    const pattern = ChangeFilter.firstMatch(path, lists.ignore);

    return pattern === undefined ? undefined : { path, rule: "ignore", pattern };
  }

  private static firstMatch(path: string, patterns: readonly string[]): string | undefined {
    return patterns.find((pattern) => new Bun.Glob(pattern).match(path));
  }

  private static byPath(one: string, other: string): number {
    if (one === other) return 0;

    return one < other ? -1 : 1;
  }
}
