import { Service } from "@asenajs/ioc";
import { isBinary } from "../../capability/git/git-utils.ts";
import { Patch } from "../../capability/git/Patch.ts";
import type { ChangedFile, DiffResult } from "../../capability/git/types/git.ts";
import { MechanicalFiles } from "./MechanicalFiles.ts";
import type { ChangeFilterLists, FilteredChange, SkippedFile } from "./types/change.ts";

/**
 * Takes the mechanical files, the binary files and the files of the project's `ignore` list out of a diff; a file that
 * matches `include` is always reviewed.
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
      const skip = this.skip(file.path, binary.has(file.path), lists);

      if (skip === undefined) files.push(file);
      else skipped.push(skip);
    }

    const kept = new Set(files.map((file) => file.path));

    return {
      files,
      patch: patch.filter((path) => kept.has(path)),
      skipped: skipped.sort((one, other) => this.byPath(one.path, other.path)),
    };
  }

  private skip(path: string, binary: boolean, lists: ChangeFilterLists): SkippedFile | undefined {
    if (this.firstMatch(path, lists.include) !== undefined) return undefined;

    for (const { rule, patterns } of MechanicalFiles.RULES) {
      if (this.firstMatch(path, patterns) !== undefined) return { path, rule };
    }

    if (binary) return { path, rule: "binary" };

    const pattern = this.firstMatch(path, lists.ignore);

    return pattern === undefined ? undefined : { path, rule: "ignore", pattern };
  }

  private firstMatch(path: string, patterns: readonly string[]): string | undefined {
    return patterns.find((pattern) => new Bun.Glob(pattern).match(path));
  }

  private byPath(one: string, other: string): number {
    if (one === other) return 0;

    return one < other ? -1 : 1;
  }
}
