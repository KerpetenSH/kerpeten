import type { FindingPlace, WrittenComment } from "./types/comment.ts";

/** A finding is written when a line comment of Kerpeten has its commit and place, or its fingerprint. */
export class WrittenFindings {
  private readonly keys: ReadonlySet<string>;
  private readonly fingerprints: ReadonlySet<string>;

  public constructor(written: readonly WrittenComment[]) {
    const marks = written.flatMap(({ kind, mark }) => (kind === "line" && mark.kind === "finding" ? [mark] : []));

    this.keys = new Set(marks.map((mark) => this.key(mark.headSha, mark.file, mark.startLine, mark.endLine)));
    this.fingerprints = new Set(marks.flatMap((mark) => (mark.fingerprint === undefined ? [] : [mark.fingerprint])));
  }

  public has(headSha: string, finding: FindingPlace): boolean {
    return (
      this.fingerprints.has(finding.fingerprint) ||
      this.keys.has(this.key(headSha, finding.file, finding.start_line, finding.end_line))
    );
  }

  private key(headSha: string, file: string, startLine: number, endLine: number): string {
    return JSON.stringify([headSha, file, startLine, endLine]);
  }
}
