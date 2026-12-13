import { Patch } from "../../capability/git/Patch.ts";
import { normalizeFindingPath } from "./review-utils.ts";
import type { DiffPart, ReviewerFinding } from "./types/review.ts";

/** Hunk locations without a note are leads for a second look, not proof the reviewer skipped them. */
export class ReviewGaps {
  private static readonly HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/gm;
  private static readonly LIMIT = 12;
  private readonly notes = new Map<string, ReviewerFinding[]>();

  public constructor(findings: readonly ReviewerFinding[]) {
    for (const finding of findings) {
      const path = normalizeFindingPath(finding.file);

      if (path !== undefined) this.notes.set(path, [...(this.notes.get(path) ?? []), finding]);
    }
  }

  public locations(parts: readonly DiffPart[]): string[] {
    const byFile = new Map<string, string[]>();

    for (const { patch, part } of parts) {
      const clipped = part?.cut;

      const sections =
        clipped === undefined
          ? new Patch(patch).sections()
          : [{ path: clipped.path, text: patch.slice(0, Math.max(0, patch.lastIndexOf("\n@@ ", clipped.limit - 1))) }];

      for (const { path, text } of sections) {
        const notes = this.notes.get(path) ?? [];

        for (const header of text.matchAll(ReviewGaps.HUNK)) {
          const start = Number(header[1]);
          const count = Number(header[2] ?? 1);
          const end = start + count - 1;

          if (count && notes.some((note) => note.start_line <= end && note.end_line >= start)) continue;

          const locations = byFile.get(path) ?? [];

          if (locations.length >= ReviewGaps.LIMIT) break;

          locations.push(count ? `${path}:${start}-${end}` : `${path}:deletion after ${start}`);
          byFile.set(path, locations);
        }
      }
    }

    const files = [...byFile.keys()].sort((a, b) => Number(this.notes.has(a)) - Number(this.notes.has(b)));
    const result: string[] = [];

    for (let round = 0; round < ReviewGaps.LIMIT; round++) {
      for (const path of files) {
        const location = byFile.get(path)?.[round];

        if (location !== undefined) result.push(location);

        if (result.length === ReviewGaps.LIMIT) return result;
      }
    }

    return result;
  }
}
