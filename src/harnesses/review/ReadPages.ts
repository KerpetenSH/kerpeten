import type { LlmToolResult } from "@kerpetensh/harness-kit";
import type { LineSpan } from "./types/review.ts";

export class ReadPages {
  /** The most files `list` names. */
  public static readonly LISTED_FILES = 200;

  private readonly read = new Map<string, LineSpan[]>();
  private readonly cut = new Map<string, Set<number>>();

  public record(result: LlmToolResult): void {
    if (result.name !== "read_file" || result.isError) return;

    const output: unknown = result.output;

    if (typeof output !== "object" || output === null) return;

    const path: unknown = Reflect.get(output, "path");
    const from: unknown = Reflect.get(output, "start_line");
    const to: unknown = Reflect.get(output, "end_line");
    const cutLines: unknown = Reflect.get(output, "cut_lines") ?? [];

    if (typeof path !== "string" || !Number.isSafeInteger(from) || !Number.isSafeInteger(to)) return;

    if (!Array.isArray(cutLines) || !cutLines.every((line) => Number.isSafeInteger(line))) return;

    const span = { from: from as number, to: to as number };

    if (span.to < span.from) return;

    this.read.set(path, [...(this.read.get(path) ?? []), span]);

    const cut = this.cut.get(path) ?? new Set<number>();

    for (const line of cutLines as number[]) cut.add(line);

    this.cut.set(path, cut);
  }

  public covers(path: string, span: LineSpan): boolean {
    for (const line of this.cut.get(path) ?? []) if (line >= span.from && line <= span.to) return false;

    const spans = [...(this.read.get(path) ?? [])].sort((one, other) => one.from - other.from);
    let next = span.from;

    for (const read of spans) {
      if (read.from > next) break;

      next = Math.max(next, read.to + 1);

      if (next > span.to) return true;
    }

    return next > span.to;
  }

  /**
   * The files read so far as the model reads them: one a line, each with the spans of lines that were read, joined
   * where they touch. At most `LISTED_FILES` files are named, and a last line counts the rest.
   */
  public list(): string {
    if (this.read.size === 0) return "(none)";

    const lines = [...this.read.entries()].slice(0, ReadPages.LISTED_FILES).map(([path, spans]) => {
      const joined: LineSpan[] = [];

      for (const span of [...spans].sort((one, other) => one.from - other.from)) {
        const last = joined.at(-1);

        if (last !== undefined && span.from <= last.to + 1) {
          joined[joined.length - 1] = { from: last.from, to: Math.max(last.to, span.to) };
        } else {
          joined.push(span);
        }
      }

      return `- ${path}: lines ${joined.map((span) => `${span.from}-${span.to}`).join(", ")}`;
    });

    const more = this.read.size - lines.length;

    return [...lines, ...(more > 0 ? [`- and ${more} more ${more === 1 ? "file" : "files"}`] : [])].join("\n");
  }
}
