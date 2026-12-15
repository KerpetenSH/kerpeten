import type {
  GeneralCommentWrite,
  LineCommentOutcome,
  LineCommentWrite,
  PlatformLineComment,
  PlatformWriter,
} from "../../../src/capability/platform/types/platform.ts";
import type { WriterCall } from "./types/writer.ts";

export class RecordingWriter implements PlatformWriter {
  public readonly calls: WriterCall[] = [];

  private readonly lines: Readonly<Record<number, LineCommentOutcome>>;
  private readonly summary: GeneralCommentWrite | undefined;
  private readonly problems: readonly string[];
  private readonly foreign: readonly string[];
  private readonly guide: GeneralCommentWrite | undefined;

  /** `summary` is the answer to every general comment, and `guide` the one to a guide comment when it is given. */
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

    if (this.guide !== undefined && body.includes("<!-- kerpeten:guide ")) return this.guide;

    return (
      this.summary ?? { kind: "written", ref: existing ?? "github:issue_comment/900", updated: existing !== undefined }
    );
  }
}
