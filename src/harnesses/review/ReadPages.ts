import type { LlmToolResult } from "@kerpetensh/harness-kit";
import type { LineSpan } from "./types/review.ts";

/**
 * The lines one reviewer session read with `read_file`, by path, as the tool's results gave them: a call that failed
 * read nothing, and a call cut at the tool's page size read only the lines its result names. A line the tool cut at its
 * line limit, which its result names in `cut_lines`, was not read whole, and no later call reads more of it.
 */
export class ReadPages {
  private readonly read = new Map<string, LineSpan[]>();
  private readonly cut = new Map<string, Set<number>>();

  /** Adds the lines the result of one tool call gave, when it is a `read_file` result that read lines. */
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
