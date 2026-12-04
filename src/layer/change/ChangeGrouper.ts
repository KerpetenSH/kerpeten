import { Service } from "@asenajs/ioc";
import { Patch } from "../../capability/git/Patch.ts";
import type { ChangedFile, DiffResult, PatchSection } from "../../capability/git/types/git.ts";
import { TestFiles } from "./TestFiles.ts";
import type { DiffGroup, DiffGroups, GroupLimits, GroupUnit } from "./types/group.ts";

/**
 * Splits a filtered diff into code groups and test groups, each reviewed in a session of its own; the diff of one file
 * is never split between groups.
 */
@Service("kerpeten:change-grouper")
export class ChangeGrouper {
  public group(change: DiffResult, tests: readonly string[], limits: GroupLimits): DiffGroups {
    this.assertLimits(limits);

    const sections = new Patch(change.patch).sections();
    const units = this.units(change, sections);
    const testFiles = new TestFiles(tests);

    const code = this.pack(
      units.filter((unit) => !testFiles.has(unit.path)),
      limits.budgetChars,
    );

    const test = this.pack(
      units.filter((unit) => testFiles.has(unit.path)),
      limits.budgetChars,
    );

    const groups = this.assemble(change.patch, sections, [...code, ...test], limits);

    return {
      code: groups.slice(0, code.length),
      tests: groups.slice(code.length),
    };
  }

  private folderOrder(one: string, other: string): number {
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

  private assertLimits(limits: GroupLimits): void {
    const { budgetChars, limitChars } = limits;

    if (!Number.isSafeInteger(budgetChars) || budgetChars < 1) {
      throw new Error(`the group budget must be a whole number of characters above 0, not ${budgetChars}`);
    }

    if (!Number.isSafeInteger(limitChars) || limitChars < budgetChars) {
      throw new Error(`the input limit must be a whole number of characters not below the budget, not ${limitChars}`);
    }
  }

  private units(change: DiffResult, sections: readonly PatchSection[]): GroupUnit[] {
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
      .sort((one, other) => this.folderOrder(one, other))
      .map((path) => ({ path, files: listed.get(path) ?? [], chars: chars.get(path) ?? 0 }));
  }

  private pack(units: readonly GroupUnit[], budget: number): GroupUnit[][] {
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

  private assemble(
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

    return texts.map(({ units, text }) => this.build(units, text.join(""), limits));
  }

  private build(units: readonly GroupUnit[], patch: string, limits: GroupLimits): DiffGroup {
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
