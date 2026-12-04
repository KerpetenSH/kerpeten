import type { LlmToolResult } from "@kerpetensh/harness-kit";
import type { LineSpan } from "./types/review.ts";

/**
 * The lines one reviewer session read with `read_file`, by path, as the results of the tool gave them; a line the tool
 * cut was not read whole.
 */
export class ReadPages {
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

  /** Whether the session read every line of `span` of the file at `path` whole. */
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
}
