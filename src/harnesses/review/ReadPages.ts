import type { LlmToolResult } from "@kerpetensh/harness-kit";
import type { LineSpan } from "./types/review.ts";

/**
 * The lines one reviewer session read with `read_file`, by path, as the tool's results gave them: a call that failed
 * read nothing, and a call cut at the tool's page size read only the lines its result names.
 */
export class ReadPages {
  private readonly read = new Map<string, LineSpan[]>();

  /** Adds the lines the result of one tool call gave, when it is a `read_file` result that read lines. */
  public record(result: LlmToolResult): void {
    if (result.name !== "read_file" || result.isError) return;

    const output: unknown = result.output;

    if (typeof output !== "object" || output === null) return;

    const path: unknown = Reflect.get(output, "path");
    const from: unknown = Reflect.get(output, "start_line");
    const to: unknown = Reflect.get(output, "end_line");

    if (typeof path !== "string" || !Number.isSafeInteger(from) || !Number.isSafeInteger(to)) return;

    const span = { from: from as number, to: to as number };

    if (span.to < span.from) return;

    this.read.set(path, [...(this.read.get(path) ?? []), span]);
  }

  /** Whether the session read every line of `span` of the file at `path`. */
  public covers(path: string, span: LineSpan): boolean {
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
