import type { UnreadDiff } from "./types/review.ts";

/** What a diff cut at the reviewer's input limit leaves out, read from the diff itself. */
export class DiffCuts {
  private static readonly HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

  /**
   * What of the diff `patch` lies past the character `at`, where it is cut: the span of the file at the head commit
   * from the first new-side line that is not shown whole to the last new-side line of the diff, and whether a removed
   * line is past the cut. A context line and an added line are on the new side; a line is shown whole when its text
   * ends before `at`.
   */
  public static unread(patch: string, at: number): UnreadDiff {
    let offset = 0;
    let next = 0;
    let inHunk = false;
    let from: number | undefined;
    let to: number | undefined;
    let removedLines = false;

    for (const line of patch.split("\n")) {
      const start = offset;

      offset += line.length + 1;

      const header = DiffCuts.HUNK.exec(line);

      if (header !== null) {
        next = Number(header[1]);
        inHunk = true;

        continue;
      }

      if (line.startsWith("diff --git ")) inHunk = false;

      if (!inHunk) continue;

      const shown = start + line.length <= at;

      if (line.startsWith("-") && !shown) removedLines = true;

      if (!line.startsWith("+") && !line.startsWith(" ")) continue;

      if (!shown) {
        from ??= next;
        to = next;
      }

      next++;
    }

    return { lines: from === undefined || to === undefined ? undefined : { from, to }, removedLines };
  }
}
