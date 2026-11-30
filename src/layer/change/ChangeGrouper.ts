import { Service } from "@asenajs/ioc";
import { GitDiff } from "../../capability/git/GitDiff.ts";
import type { ChangedFile, DiffResult, PatchSection } from "../../capability/git/types/git.ts";
import { TestFiles } from "./TestFiles.ts";
import type { DiffGroup, DiffGroups, GroupLimits, GroupUnit } from "./types/group.ts";

/**
 * Splits a diff the change filter left into groups, each to be reviewed in a session of its own. Pure: the same diff,
 * the same globs and the same limits always give the same groups, whatever order the diff lists its files in, and
 * nothing outside the program is read.
 *
 * The unit is a path: every patch section of a path stays in one group, so a file's diff is never split. A path that
 * matches a built-in glob of `TestFiles` or a glob of the project's `tests` list goes to the test groups, every other
 * path to the code groups. A renamed file is matched by its new path, a deleted one by its old path.
 *
 * Each kind is filled on its own. Its paths are put in folder order, one folder name after another, with the files of
 * a folder before its subfolders, so the files of one folder stand together. Then they are taken in that order into
 * the open group while it stays within the budget; a path that would take it over closes it and opens the next. A
 * path whose diff alone is longer than the budget closes the open group and gets a group of its own, marked
 * `over_budget`, or `over_limit` when it is longer than the reviewer's input limit too.
 *
 * Every changed file is in exactly one group. A patch section of a file the diff does not list is refused, as the
 * change filter refuses it: it could be in no group.
 *
 * The patch is parsed once: its sections give each path its size and, walked once in the diff's order, each group its
 * patch.
 */
@Service("kerpeten:change-grouper")
export class ChangeGrouper {
  public group(change: DiffResult, tests: readonly string[], limits: GroupLimits): DiffGroups {
    ChangeGrouper.assertLimits(limits);

    const sections = GitDiff.sections(change.patch);
    const units = ChangeGrouper.units(change, sections);

    const code = ChangeGrouper.pack(
      units.filter((unit) => !ChangeGrouper.isTest(unit.path, tests)),
      limits.budgetChars,
    );

    const test = ChangeGrouper.pack(
      units.filter((unit) => ChangeGrouper.isTest(unit.path, tests)),
      limits.budgetChars,
    );

    const groups = ChangeGrouper.assemble(change.patch, sections, [...code, ...test], limits);

    return {
      code: groups.slice(0, code.length),
      tests: groups.slice(code.length),
    };
  }

  /** Whether `path` is a test file by a built-in glob of `TestFiles` or by a glob of the project's `tests` list. */
  public static isTest(path: string, tests: readonly string[]): boolean {
    return [...TestFiles.PATTERNS, ...tests].some((glob) => new Bun.Glob(glob).match(path));
  }

  /**
   * The order paths are grouped in: one folder name after another, the files of a folder before its subfolders, and
   * names compared by their characters, so the order depends on nothing but the paths.
   */
  public static folderOrder(one: string, other: string): number {
    const left = one.split("/");
    const right = other.split("/");

    for (let index = 0; index < Math.min(left.length, right.length); index++) {
      const a = left[index] ?? "";
      const b = right[index] ?? "";

      if (a === b) continue;

      const aIsFile = index === left.length - 1;
      const bIsFile = index === right.length - 1;

      if (aIsFile !== bIsFile) return aIsFile ? -1 : 1;

      return a < b ? -1 : 1;
    }

    return left.length - right.length;
  }

  private static assertLimits(limits: GroupLimits): void {
    const { budgetChars, limitChars } = limits;

    if (!Number.isSafeInteger(budgetChars) || budgetChars < 1) {
      throw new Error(`the group budget must be a whole number of characters above 0, not ${budgetChars}`);
    }

    if (!Number.isSafeInteger(limitChars) || limitChars < budgetChars) {
      throw new Error(`the input limit must be a whole number of characters not below the budget, not ${limitChars}`);
    }
  }

  private static units(change: DiffResult, sections: readonly PatchSection[]): GroupUnit[] {
    const listed = new Map<string, ChangedFile[]>();

    for (const file of change.files) listed.set(file.path, [...(listed.get(file.path) ?? []), file]);

    const chars = new Map<string, number>();

    for (const section of sections) {
      if (!listed.has(section.path)) {
        throw new Error(`the patch has a section for ${JSON.stringify(section.path)}, which is not a changed file`);
      }

      chars.set(section.path, (chars.get(section.path) ?? 0) + section.text.length);
    }

    return [...listed.keys()]
      .sort((one, other) => ChangeGrouper.folderOrder(one, other))
      .map((path) => ({ path, files: listed.get(path) ?? [], chars: chars.get(path) ?? 0 }));
  }

  private static pack(units: readonly GroupUnit[], budget: number): GroupUnit[][] {
    const groups: GroupUnit[][] = [];
    let open: GroupUnit[] = [];
    let size = 0;

    for (const unit of units) {
      const alone = unit.chars > budget;

      if (open.length > 0 && (alone || size + unit.chars > budget)) {
        groups.push(open);
        open = [];
        size = 0;
      }

      if (alone) {
        groups.push([unit]);

        continue;
      }

      open.push(unit);
      size += unit.chars;
    }

    if (open.length > 0) groups.push(open);

    return groups;
  }

  /**
   * The groups of `groups`, in their order, each with its patch: the text before the first section, then every section
   * of the group's paths in the diff's order, as `GitDiff.filterPatch` gives it, from one walk over the sections.
   */
  private static assemble(
    patch: string,
    sections: readonly PatchSection[],
    groups: readonly (readonly GroupUnit[])[],
    limits: GroupLimits,
  ): DiffGroup[] {
    const sectionChars = sections.reduce((total, section) => total + section.text.length, 0);
    const head = patch.slice(0, patch.length - sectionChars);
    const texts = groups.map((units) => ({ units, text: [head] }));
    const owner = new Map<string, string[]>();

    for (const { units, text } of texts) {
      for (const unit of units) owner.set(unit.path, text);
    }

    for (const section of sections) {
      const text = owner.get(section.path);

      if (text === undefined) throw new Error(`the patch section of ${JSON.stringify(section.path)} is in no group`);

      text.push(section.text);
    }

    return texts.map(({ units, text }) => ChangeGrouper.build(units, text.join(""), limits));
  }

  private static build(units: readonly GroupUnit[], patch: string, limits: GroupLimits): DiffGroup {
    const chars = units.reduce((total, unit) => total + unit.chars, 0);

    const fit =
      chars <= limits.budgetChars ? "within_budget" : chars <= limits.limitChars ? "over_budget" : "over_limit";

    return {
      files: units.flatMap((unit) => unit.files),
      patch,
      chars,
      fit,
    };
  }
}
