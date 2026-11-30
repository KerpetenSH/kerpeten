import { unquotePath } from "./git-utils.ts";
import type { PatchSection } from "./types/git.ts";

/**
 * The text of a patch as `git diff` writes it, read without git: its sections, one per file, the patch without some
 * of them, and whether every hunk is whole.
 */
export class Patch {
  private static readonly HUNK = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;

  private static readonly DIFF_HEADER = "diff --git ";

  private readonly text: string;

  public constructor(text: string) {
    this.text = text;
  }

  /** Throws when a hunk is malformed, holds a line that is no hunk line, or is shorter or longer than its header says. */
  public assertComplete(): void {
    let oldLeft = 0;
    let newLeft = 0;
    const lines = this.text.split("\n");

    if (lines.at(-1) === "") lines.pop();

    for (const line of lines) {
      if (oldLeft > 0 || newLeft > 0) {
        const tag = line.charAt(0);

        if (tag === "\\") continue;

        if (tag === "+") newLeft--;
        else if (tag === "-") oldLeft--;
        else if (tag === " ") {
          oldLeft--;
          newLeft--;
        } else throw new Error(`unexpected line inside a hunk: ${JSON.stringify(line.slice(0, 80))}`);

        if (oldLeft < 0 || newLeft < 0) throw new Error("hunk is longer than its header says");

        continue;
      }

      if (!line.startsWith("@@ ")) continue;

      const match = Patch.HUNK.exec(line);

      if (match === null) throw new Error(`malformed hunk header ${line}`);

      oldLeft = match[1] === undefined ? 1 : Number(match[1]);
      newLeft = match[2] === undefined ? 1 : Number(match[2]);
    }

    if (oldLeft > 0 || newLeft > 0) throw new Error("diff ended inside a hunk");
  }

  /** The patch without the sections of the files `keep` refuses, by the path the patch gives each file. */
  public filter(keep: (path: string) => boolean): string {
    const starts = this.sectionStarts();

    if (starts.length === 0) return this.text;

    let result = this.text.slice(0, starts[0]);

    for (const section of this.sections()) {
      if (keep(section.path)) result += section.text;
    }

    return result;
  }

  /**
   * The sections of the patch, one per file and in the patch's order, each with the path the patch gives its file:
   * the new path of a renamed file, the old path of a deleted one.
   */
  public sections(): PatchSection[] {
    const starts = this.sectionStarts();

    return starts.map((start, index) => {
      const text = this.text.slice(start, starts[index + 1] ?? this.text.length);

      return { path: this.sectionPath(text), text };
    });
  }

  private sectionStarts(): number[] {
    const starts: number[] = [];

    if (this.text.startsWith(Patch.DIFF_HEADER)) starts.push(0);

    let at = this.text.indexOf(`\n${Patch.DIFF_HEADER}`);

    while (at >= 0) {
      starts.push(at + 1);
      at = this.text.indexOf(`\n${Patch.DIFF_HEADER}`, at + 1);
    }

    return starts;
  }

  private headerPath(line: string, marker: "--- " | "+++ ", prefix: "a/" | "b/"): string | undefined {
    const raw = line.slice(marker.length).replace(/\t$/, "");

    if (raw === "/dev/null") return undefined;

    const path = unquotePath(raw);

    if (!path.startsWith(prefix)) throw new Error(`unexpected diff header ${line}`);

    return path.slice(prefix.length);
  }

  private headerLinePath(line: string): string | undefined {
    const names = line.slice(Patch.DIFF_HEADER.length);

    if (names.length % 2 === 0 || names.charAt((names.length - 1) / 2) !== " ") return undefined;

    const half = (names.length - 1) / 2;
    const before = unquotePath(names.slice(0, half));
    const after = unquotePath(names.slice(half + 1));

    if (!before.startsWith("a/") || !after.startsWith("b/") || before.slice(2) !== after.slice(2)) return undefined;

    return after.slice(2);
  }

  private sectionPath(section: string): string {
    const lines = section.split("\n");
    let renamed: string | undefined;
    let added: string | undefined;
    let removed: string | undefined;

    for (const line of lines.slice(1)) {
      if (line.startsWith("@@ ") || line.startsWith("Binary files ")) break;

      if (line.startsWith("rename to ")) renamed = unquotePath(line.slice("rename to ".length));
      else if (line.startsWith("copy to ")) renamed = unquotePath(line.slice("copy to ".length));
      else if (line.startsWith("+++ ")) added = this.headerPath(line, "+++ ", "b/");
      else if (line.startsWith("--- ")) removed = this.headerPath(line, "--- ", "a/");
    }

    const path = renamed ?? added ?? removed ?? this.headerLinePath(lines[0] ?? "");

    if (path === undefined) throw new Error(`cannot tell the path of diff section ${lines[0] ?? ""}`);

    return path;
  }
}
