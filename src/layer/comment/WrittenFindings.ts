import type { FindingPlace, WrittenComment } from "./types/comment.ts";

/**
 * Whether a finding is already written: a line comment of Kerpeten has a marker with the same commit, the same file and
 * the same first and last line.
 */
export class WrittenFindings {
  private readonly keys: ReadonlySet<string>;

  public constructor(written: readonly WrittenComment[]) {
    this.keys = new Set(
      written.flatMap(({ kind, mark }) =>
        kind === "line" && mark.kind === "finding"
          ? [this.key(mark.headSha, mark.file, mark.startLine, mark.endLine)]
          : [],
      ),
    );
  }

  public has(headSha: string, finding: FindingPlace): boolean {
    return this.keys.has(this.key(headSha, finding.file, finding.start_line, finding.end_line));
  }

  private key(headSha: string, file: string, startLine: number, endLine: number): string {
    return JSON.stringify([headSha, file, startLine, endLine]);
  }
}
