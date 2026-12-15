import type { CommentMark } from "./types/comment.ts";

/** A finding marker is written as version 2, with the fingerprint of its finding; version 1 markers are still read. */
export class CommentMarker {
  public static readonly FINDING_VERSION = 2;

  public static readonly FIRST_FINDING_VERSION = 1;

  public static readonly SUMMARY_VERSION = 1;

  public static readonly GUIDE_VERSION = 1;

  public static readonly MAX_LINE = 999_999_999;

  private static readonly SHA = /^[0-9a-f]{40}$/;

  private static readonly FINGERPRINT = /^[0-9a-f]{64}$/;

  public static readonly FINDING = new RegExp(
    `^<!-- kerpeten:finding v${CommentMarker.FINDING_VERSION} head=([0-9a-f]{40}) file=([A-Za-z0-9_-]+) lines=([1-9][0-9]{0,8})-([1-9][0-9]{0,8}) fingerprint=([0-9a-f]{64}) -->$`,
  );

  public static readonly FIRST_FINDING = new RegExp(
    `^<!-- kerpeten:finding v${CommentMarker.FIRST_FINDING_VERSION} head=([0-9a-f]{40}) file=([A-Za-z0-9_-]+) lines=([1-9][0-9]{0,8})-([1-9][0-9]{0,8}) -->$`,
  );

  public static readonly SUMMARY = new RegExp(
    `^<!-- kerpeten:summary v${CommentMarker.SUMMARY_VERSION} head=([0-9a-f]{40}) -->$`,
  );

  public static readonly GUIDE = new RegExp(
    `^<!-- kerpeten:guide v${CommentMarker.GUIDE_VERSION} head=([0-9a-f]{40}) -->$`,
  );

  public static readonly LINE_END = /\r\n|\r|\n/;

  public readonly mark: CommentMark;

  /**
   * Throws when the commit is not 40 hex characters, the path is empty or not well formed, the lines are not a range
   * from 1 to `MAX_LINE`, or the version and the fingerprint do not fit together.
   */
  public constructor(mark: CommentMark) {
    this.assertSha(mark.headSha);

    if (mark.kind === "summary" && mark.version !== CommentMarker.SUMMARY_VERSION) {
      throw new RangeError(`a summary marker has no version ${mark.version}`);
    }

    if (mark.kind === "guide" && mark.version !== CommentMarker.GUIDE_VERSION) {
      throw new RangeError(`a guide marker has no version ${mark.version}`);
    }

    if (mark.kind === "finding") {
      if (mark.file === "" || !mark.file.isWellFormed()) {
        throw new RangeError(`a comment marker cannot hold the path ${JSON.stringify(mark.file)}`);
      }

      if (!this.isLine(mark.startLine) || !this.isLine(mark.endLine) || mark.startLine > mark.endLine) {
        throw new RangeError(`a comment marker cannot hold the lines ${mark.startLine}-${mark.endLine}`);
      }

      this.assertFingerprint(mark.version, mark.fingerprint);
    }

    this.mark = mark;
  }

  public line(): string {
    const { mark } = this;

    if (mark.kind === "summary") return `<!-- kerpeten:summary v${mark.version} head=${mark.headSha} -->`;

    if (mark.kind === "guide") return `<!-- kerpeten:guide v${mark.version} head=${mark.headSha} -->`;

    const file = Buffer.from(mark.file, "utf8").toString("base64url");
    const fingerprint = mark.fingerprint === undefined ? "" : ` fingerprint=${mark.fingerprint}`;

    return `<!-- kerpeten:finding v${mark.version} head=${mark.headSha} file=${file} lines=${mark.startLine}-${mark.endLine}${fingerprint} -->`;
  }

  private assertSha(headSha: string): void {
    if (!CommentMarker.SHA.test(headSha)) {
      throw new RangeError(`a comment marker needs a commit of 40 hex characters, not ${JSON.stringify(headSha)}`);
    }
  }

  private assertFingerprint(version: number, fingerprint: string | undefined): void {
    if (version === CommentMarker.FIRST_FINDING_VERSION) {
      if (fingerprint !== undefined) throw new RangeError("a finding marker of version 1 holds no fingerprint");

      return;
    }

    if (version !== CommentMarker.FINDING_VERSION) throw new RangeError(`a finding marker has no version ${version}`);

    if (fingerprint === undefined || !CommentMarker.FINGERPRINT.test(fingerprint)) {
      throw new RangeError(
        `a finding marker needs a fingerprint of 64 hex characters, not ${JSON.stringify(fingerprint)}`,
      );
    }
  }

  private isLine(line: number): boolean {
    return Number.isSafeInteger(line) && line >= 1 && line <= CommentMarker.MAX_LINE;
  }
}
