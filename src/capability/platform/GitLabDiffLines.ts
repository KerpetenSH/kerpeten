import type { GitLabDiffLine } from "./types/gitlab.ts";

/**
 * The lines of one file on the new side of a GitLab merge request diff, with the old number of each unchanged line. A
 * hunk line that cannot be read makes the constructor throw a `RangeError`.
 */
export class GitLabDiffLines {
  private static readonly HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

  private static readonly SHOWN_CHARS = 80;

  private readonly lines: ReadonlyMap<number, GitLabDiffLine>;

  public constructor(diff: string) {
    const lines = new Map<number, GitLabDiffLine>();
    let oldLine = 0;
    let newLine = 0;
    let oldLeft = 0;
    let newLeft = 0;
    const texts = diff.split("\n");

    if (texts.at(-1) === "") texts.pop();

    for (const text of texts) {
      if (oldLeft <= 0 && newLeft <= 0) {
        const hunk = GitLabDiffLines.HUNK.exec(text);

        if (hunk === null) continue;

        oldLine = Number(hunk[1]);
        oldLeft = hunk[2] === undefined ? 1 : Number(hunk[2]);
        newLine = Number(hunk[3]);
        newLeft = hunk[4] === undefined ? 1 : Number(hunk[4]);

        continue;
      }

      const tag = text.charAt(0);

      if (tag === "\\") continue;

      if (tag === "+") {
        lines.set(newLine++, { kind: "added" });
        newLeft--;
      } else if (tag === "-") {
        oldLine++;
        oldLeft--;
      } else if (tag === " " || text === "") {
        lines.set(newLine++, { kind: "unchanged", oldLine: oldLine++ });
        oldLeft--;
        newLeft--;
      } else {
        throw new RangeError(
          `unexpected line inside a hunk: ${JSON.stringify(text.slice(0, GitLabDiffLines.SHOWN_CHARS))}`,
        );
      }

      if (oldLeft < 0 || newLeft < 0) throw new RangeError("a hunk is longer than its header says");
    }

    this.lines = lines;
  }

  public get empty(): boolean {
    return this.lines.size === 0;
  }

  /** What line `line` of the file as the change leaves it is in the diff, or `undefined` when it is in no hunk. */
  public at(line: number): GitLabDiffLine | undefined {
    return this.lines.get(line);
  }
}
