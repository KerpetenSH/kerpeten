import { ToolError } from "@kerpetensh/harness-kit";
import type { SplitLine } from "../../text/types/text.ts";
import { ToolLimits } from "../ToolLimits.ts";
import type { PageAnswer, PageTail } from "./types/read-file.ts";

/**
 * One call's page of a text file that is read line by line: the lines from `start` to `end`, within the limits of
 * `ToolLimits.READ_FILE_*`. The reader gives every line of the file to `take`, and `answer` is what the tool gives
 * back for the page. A range whose end is before its start is a `ToolError`.
 */
export class ReadFilePage {
  private readonly lines: string[] = [];
  private readonly cutLines: number[] = [];
  private readonly first: number;
  private readonly requestedEnd: number | undefined;
  private readonly last: number;
  private readonly tailLines: string[] = [];
  private readonly tailCut: boolean[] = [];
  private bytes = 0;
  private full = false;
  private lineCount = 0;

  public constructor(start: number, end?: number) {
    if (end !== undefined && end < start) throw new ToolError("end_line must not be before start_line");

    this.first = start;
    this.requestedEnd = end;
    this.last = Math.min(end ?? Number.POSITIVE_INFINITY, start + ToolLimits.READ_FILE_MAX_LINES - 1);
  }

  public take(line: SplitLine): void {
    this.lineCount += 1;

    const text = line.cut ? `${line.text}${ToolLimits.LINE_CUT_SUFFIX}` : line.text;

    this.tailLines[(this.lineCount - 1) % ToolLimits.READ_FILE_TAIL_LINES] = text;

    this.tailCut[(this.lineCount - 1) % ToolLimits.READ_FILE_TAIL_LINES] = line.cut;

    if (this.full || this.lineCount < this.first || this.lineCount > this.last) return;

    const entry = `${this.lineCount}\t${text}`;
    const bytes = Buffer.byteLength(entry, "utf8") + (this.lines.length > 0 ? 1 : 0);

    if (this.bytes + bytes > ToolLimits.READ_FILE_MAX_BYTES) {
      this.full = true;

      return;
    }

    this.lines.push(entry);
    this.bytes += bytes;

    if (line.cut) this.cutLines.push(this.lineCount);
  }

  private tail(): PageTail {
    const lines: string[] = [];
    const cutLines: number[] = [];
    let bytes = 0;
    const oldest = Math.max(1, this.lineCount - ToolLimits.READ_FILE_TAIL_LINES + 1);

    for (let n = this.lineCount; n >= oldest; n--) {
      const slot = (n - 1) % ToolLimits.READ_FILE_TAIL_LINES;
      const entry = `${n}\t${this.tailLines[slot] ?? ""}`;

      bytes += Buffer.byteLength(entry, "utf8") + (lines.length > 0 ? 1 : 0);

      if (bytes > ToolLimits.READ_FILE_MAX_BYTES) break;

      lines.unshift(entry);

      if (this.tailCut[slot] === true) cutLines.unshift(n);
    }

    return { first: this.lineCount - lines.length + 1, lines, cutLines };
  }

  /**
   * The page as a tool answers with it, once every line was taken: the numbered lines, the range they cover, the
   * count of lines of the file and whether more of the asked range remains, with the notice that says how to go on.
   * A start past the end of the file gives the last lines of the file and a notice that says so.
   */
  public answer(): PageAnswer {
    const start = this.first;
    const total = this.lineCount;

    if (start > Math.max(total, 1)) {
      const tail = this.tail();

      return {
        start_line: tail.first,
        end_line: total,
        total_lines: total,
        truncated: false,
        notice: `start_line ${start} is past the end of the file (${total} lines); showing its last ${tail.lines.length} lines.`,
        content: tail.lines.join("\n"),
        ...(tail.cutLines.length === 0 ? {} : { cut_lines: tail.cutLines }),
      };
    }

    const end = start - 1 + this.lines.length;
    const truncated = end < Math.min(this.requestedEnd ?? total, total);

    return {
      start_line: start,
      end_line: end,
      total_lines: total,
      truncated,
      ...(truncated
        ? { notice: `Output truncated. If you need more of this file, continue with start_line ${end + 1}.` }
        : {}),
      content: this.lines.join("\n"),
      ...(this.cutLines.length === 0 ? {} : { cut_lines: this.cutLines }),
    };
  }
}
