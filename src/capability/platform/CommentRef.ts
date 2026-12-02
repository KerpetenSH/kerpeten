import type { CommentRefKind, PlatformKind } from "./types/platform.ts";

/**
 * The reference of a comment on its platform, as a review gives it for a written finding (`comment_ref`): the
 * platform, the kind of comment and the platform's id of it, written `<platform>:<kind>/<id>`. With the merge request
 * known it is enough to find the comment again. This class writes the form and `parseCommentRef` reads it.
 *
 * - `github:review_comment/<id>`: a comment on lines of a pull request.
 * - `github:issue_comment/<id>`: a comment of the conversation of a pull request, which the summary comment is.
 * - `github:review/<id>`: the body of a review.
 * - `gitlab:note/<id>`: a note of a merge request, in its diff or in its conversation; the summary comment is one.
 *
 * The id is digits without a leading zero, and the whole text is 1 to `MAX_LENGTH` characters. Anything else is no
 * reference: `parseCommentRef` and the constructor throw a `RangeError` for it.
 */
export class CommentRef {
  public static readonly MAX_LENGTH = 256;

  public static readonly FORM = /^([a-z]+):([a-z_]+)\/([1-9][0-9]*)$/;

  private static readonly ID = /^[1-9][0-9]*$/;

  public static readonly PLATFORMS: readonly PlatformKind[] = ["github", "gitlab"];

  public static readonly KINDS: Readonly<Record<PlatformKind, readonly CommentRefKind[]>> = {
    github: ["review_comment", "issue_comment", "review"],
    gitlab: ["note"],
  };

  public static readonly SHOWN_CHARS = 80;

  public readonly platform: PlatformKind;
  public readonly kind: CommentRefKind;
  public readonly id: string;

  /** The reference of the comment `id` of `kind` on `platform`. */
  public constructor(platform: PlatformKind, kind: CommentRefKind, id: string | number) {
    const digits = String(id);

    if (!CommentRef.ID.test(digits)) throw new RangeError(`not the id of a comment: ${this.shown(digits)}`);

    if (!CommentRef.KINDS[platform].includes(kind)) {
      throw new RangeError(`${platform} has no comment of the kind ${kind}`);
    }

    this.platform = platform;
    this.kind = kind;
    this.id = digits;

    if (this.text.length > CommentRef.MAX_LENGTH) {
      throw new RangeError(`a comment reference has at most ${CommentRef.MAX_LENGTH} characters`);
    }
  }

  private shown(text: string): string {
    return JSON.stringify(text.slice(0, CommentRef.SHOWN_CHARS));
  }

  /** The reference as text: `<platform>:<kind>/<id>`. */
  public get text(): string {
    return `${this.platform}:${this.kind}/${this.id}`;
  }

  /**
   * Whether the comment can be one of the conversation of a merge request, the only kind the summary comment of a
   * review is written as. On GitHub the ref says it: a review body or a line comment that ends with the summary's
   * marker is somebody's copy. On GitLab every comment is a note, one of the conversation and one in the diff alike, so
   * the ref of a note can be one and the comment has to be a general one too, which its kind says.
   */
  public get inConversation(): boolean {
    return this.kind === "issue_comment" || this.kind === "note";
  }
}
