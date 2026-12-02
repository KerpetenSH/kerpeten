import type { CommentMark } from "./types/comment.ts";

/**
 * The hidden marker that ends every comment Kerpeten writes: an HTML comment, so a reader of the merge request does
 * not see it. It writes a marker; `readCommentMarker` reads it back from the text of a comment.
 *
 * A line comment ends with `<!-- kerpeten:finding v1 head=<commit> file=<path> lines=<start>-<end> -->`, the summary
 * comment with `<!-- kerpeten:summary v1 head=<commit> -->`. The commit is 40 hex characters. In a line comment it is
 * the commit the review was of. In the summary comment it is the last reviewed commit of the merge request, which the
 * next run reads to review only what came after it: the commit a whole run was of, and the commit a run that was not
 * whole started from, so that the next run does not skip what that run missed. It is the one place the last reviewed
 * commit is kept. The path is written as base64url of its UTF-8 bytes, so no character of a path can end the HTML
 * comment or add a field, and the reader gets the exact path back.
 *
 * The reader takes a marker only as the last line of the text that is not empty, and only when the whole line fits
 * the pattern. A marker anywhere else in the text, one of another version and one that is not written the one way the
 * writer writes it are no marker.
 */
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

  public static readonly LINE_END = /\r\n|\r|\n/;

  public readonly mark: CommentMark;

  /**
   * The marker that holds `mark`. A commit that is not 40 hex characters, an empty path or one that is not well formed,
   * and lines that are not a range from 1 to `MAX_LINE` are refused.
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

  /** The marker as the one line that ends a comment. */
  public line(): string {
    const { mark } = this;

    if (mark.kind === "summary") return `<!-- kerpeten:summary v${mark.version} head=${mark.headSha} -->`;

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
