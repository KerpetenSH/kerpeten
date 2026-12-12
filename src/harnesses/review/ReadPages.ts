import type { LlmToolResult } from "@kerpetensh/harness-kit";
import type { FollowUpMode, LineSpan } from "./types/review.ts";

export class ReadPages {
  /** The most files `list` names. */
  public static readonly LISTED_FILES = 200;

  private readonly read = new Map<string, LineSpan[]>();
  private readonly cut = new Map<string, Set<number>>();
  private readonly hits: Map<string, Set<number>> | undefined;

  public constructor(mode?: FollowUpMode) {
    if (mode === "context" || mode === "both") this.hits = new Map();
  }

  public record(result: LlmToolResult): void {
    if (this.hits && result.name === "grep" && !result.isError) this.recordHits(result.output, this.hits);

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

  private recordHits(output: unknown, hits: Map<string, Set<number>>): void {
    if (typeof output !== "object" || output === null || !("matches" in output) || !Array.isArray(output.matches))
      return;

    const matches: readonly unknown[] = output.matches;

    for (const match of matches) {
      if (typeof match !== "object" || match === null || !("path" in match) || !("line" in match)) continue;

      const { path, line } = match;

      if (typeof path !== "string" || typeof line !== "number" || !Number.isSafeInteger(line) || line < 1) continue;

      const lines = hits.get(path) ?? new Set<number>();

      lines.add(line);
      hits.set(path, lines);
    }
  }

  public externalTargets(changed: readonly string[]): string[] | undefined {
    const files = new Set(changed);
    const targets: string[] = [];
    let externalHits = false;

    for (const [path, lines] of this.hits ?? []) {
      if (files.has(path)) continue;

      externalHits = true;

      for (const line of lines) {
        if (this.covers(path, { from: line, to: line })) continue;

        targets.push(`${path}:${line}`);

        if (targets.length === 6) return targets;

        break;
      }
    }

    if (targets.length > 0) return targets;

    return externalHits || [...this.read.keys()].some((path) => !files.has(path)) ? undefined : [];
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
