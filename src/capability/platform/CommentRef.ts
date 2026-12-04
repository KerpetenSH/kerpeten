import type { CommentRefKind, PlatformKind } from "./types/platform.ts";

/**
 * The reference of a comment on its platform, written `<platform>:<kind>/<id>`; text that is no reference throws a
 * `RangeError`.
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

  public get text(): string {
    return `${this.platform}:${this.kind}/${this.id}`;
  }

  /** Whether the comment can be one of the conversation of a merge request, where the summary comment is written. */
  public get inConversation(): boolean {
    return this.kind === "issue_comment" || this.kind === "note";
  }
}
