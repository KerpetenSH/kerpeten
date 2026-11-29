import type { GitLabDiffLine } from "./types/gitlab.ts";

/**
 * The lines of one file that GitLab shows in the diff of a merge request, on the new side: read from the `diff` text
 * GitLab gives for the file, which is its hunks, each from its `@@` line on. For a line of the file as the change
 * leaves it, it says whether the change added the line or left it as it was, and for a line it left, the number the
 * line had before. GitLab places a comment on an added line by its new number alone, and on an unchanged line only
 * with both numbers, so the old number has to come from the same diff GitLab places the comment in.
 *
 * A line that is in no hunk is not known here: its old number cannot be read from the text. A file without a hunk,
 * as one that was only renamed, has no line at all. A line inside a hunk that is none of an added, a removed or an
 * unchanged line makes the text unreadable: `of` throws a `RangeError`, because line numbers counted past such a line
 * would be wrong.
 */
export class GitLabDiffLines {
  private static readonly HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

  private static readonly SHOWN_CHARS = 80;

  private readonly lines: ReadonlyMap<number, GitLabDiffLine>;

  private constructor(lines: ReadonlyMap<number, GitLabDiffLine>) {
    this.lines = lines;
  }

  /** The lines of the file whose diff is `diff`. */
  public static of(diff: string): GitLabDiffLines {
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

    return new GitLabDiffLines(lines);
  }

  /** Whether the diff shows no line of the file as the change leaves it. */
  public get empty(): boolean {
    return this.lines.size === 0;
  }

  /** What line `line` of the file as the change leaves it is in the diff, or `undefined` when it is in no hunk. */
  public at(line: number): GitLabDiffLine | undefined {
    return this.lines.get(line);
  }
}
