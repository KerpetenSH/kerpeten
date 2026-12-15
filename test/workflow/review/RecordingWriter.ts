import type {
  GeneralCommentWrite,
  LineCommentOutcome,
  LineCommentWrite,
  PlatformLineComment,
  PlatformWriter,
} from "../../../src/capability/platform/types/platform.ts";
import { readCommentMarker } from "../../../src/layer/comment/comment-utils.ts";
import type { WriterCall } from "./types/writer.ts";

export class RecordingWriter implements PlatformWriter {
  public readonly calls: WriterCall[] = [];

  private readonly lines: Readonly<Record<number, LineCommentOutcome>>;
  private readonly summary: GeneralCommentWrite | undefined;
  private readonly problems: readonly string[];
  private readonly foreign: readonly string[];
  private readonly guide: GeneralCommentWrite | undefined;

  /**
   * `summary` answers each general comment and `guide` one whose last line is the guide marker, when given. A new
   * summary gets `github:issue_comment/900` and a new guide `github:issue_comment/901`.
   */
  public constructor(
    lines: Readonly<Record<number, LineCommentOutcome>> = {},
    summary?: GeneralCommentWrite,
    problems: readonly string[] = [],
    foreign: readonly string[] = [],
    guide?: GeneralCommentWrite,
  ) {
    this.lines = lines;
    this.summary = summary;
    this.problems = problems;
    this.foreign = foreign;
    this.guide = guide;
  }

  public async blocked(): Promise<string | undefined> {
    return undefined;
  }

  public async writeLineComments(
    number: number,
    headSha: string,
    comments: readonly PlatformLineComment[],
  ): Promise<LineCommentWrite> {
    this.calls.push({ kind: "lines", number, headSha, comments });

    return {
      outcomes: comments.map(
        (comment) =>
          this.lines[comment.endLine] ?? { kind: "written", ref: `github:review_comment/${comment.endLine}` },
      ),
      problems: this.problems,
    };
  }

  public async writeGeneralComment(number: number, body: string, existing?: string): Promise<GeneralCommentWrite> {
    this.calls.push({ kind: "summary", number, body, existing });

    if (existing !== undefined && this.foreign.includes(existing)) {
      return { kind: "refused", reason: `not written: the platform does not let this account change ${existing}` };
    }

    const isGuide = readCommentMarker(body)?.mark.kind === "guide";

    if (isGuide && this.guide !== undefined) return this.guide;

    const ref = existing ?? `github:issue_comment/${isGuide ? 901 : 900}`;

    return this.summary ?? { kind: "written", ref, updated: existing !== undefined };
  }
}
