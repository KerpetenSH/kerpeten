import type { CommentMark } from "./types/comment.ts";

export class CommentMarker {
  public static readonly VERSION = 1;

  public static readonly MAX_LINE = 999_999_999;

  private static readonly SHA = /^[0-9a-f]{40}$/;

  public static readonly FINDING = new RegExp(
    `^<!-- kerpeten:finding v${CommentMarker.VERSION} head=([0-9a-f]{40}) file=([A-Za-z0-9_-]+) lines=([1-9][0-9]{0,8})-([1-9][0-9]{0,8}) -->$`,
  );

  public static readonly SUMMARY = new RegExp(
    `^<!-- kerpeten:summary v${CommentMarker.VERSION} head=([0-9a-f]{40}) -->$`,
  );

  public static readonly GUIDE = new RegExp(`^<!-- kerpeten:guide v${CommentMarker.VERSION} head=([0-9a-f]{40}) -->$`);

  public static readonly LINE_END = /\r\n|\r|\n/;

  public readonly mark: CommentMark;

  /**
   * Throws when the commit is not 40 hex characters, the path is empty or not well formed, or the lines are not a range
   * from 1 to `MAX_LINE`.
   */
  public constructor(mark: CommentMark) {
    this.assertSha(mark.headSha);

    if (mark.kind === "finding") {
      if (mark.file === "" || !mark.file.isWellFormed()) {
        throw new RangeError(`a comment marker cannot hold the path ${JSON.stringify(mark.file)}`);
      }

      if (!this.isLine(mark.startLine) || !this.isLine(mark.endLine) || mark.startLine > mark.endLine) {
        throw new RangeError(`a comment marker cannot hold the lines ${mark.startLine}-${mark.endLine}`);
      }
    }

    this.mark = mark;
  }

  public line(): string {
    const { mark } = this;

    if (mark.kind === "summary") return `<!-- kerpeten:summary v${mark.version} head=${mark.headSha} -->`;

    if (mark.kind === "guide") return `<!-- kerpeten:guide v${mark.version} head=${mark.headSha} -->`;

    const file = Buffer.from(mark.file, "utf8").toString("base64url");

    return `<!-- kerpeten:finding v${mark.version} head=${mark.headSha} file=${file} lines=${mark.startLine}-${mark.endLine} -->`;
  }

  private assertSha(headSha: string): void {
    if (!CommentMarker.SHA.test(headSha)) {
      throw new RangeError(`a comment marker needs a commit of 40 hex characters, not ${JSON.stringify(headSha)}`);
    }
  }

  private isLine(line: number): boolean {
    return Number.isSafeInteger(line) && line >= 1 && line <= CommentMarker.MAX_LINE;
  }
}
