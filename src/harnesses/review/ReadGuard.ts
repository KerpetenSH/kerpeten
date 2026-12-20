import { posix } from "node:path";
import type { InterceptVerdict, LlmToolCall, LlmToolResult, ToolInterceptor } from "@kerpetensh/harness-kit";
import { ToolLimits } from "../../tools/ToolLimits.ts";
import type { LineSpan, ReadGuardFile, ReadRequest } from "./types/review.ts";

/**
 * Stops a reviewer session from reading the same lines of a file again while those lines are still in the session,
 * and caps re-reads of the same lines across compactions.
 */
export class ReadGuard implements ToolInterceptor {
  public static readonly MAX_SESSION_READS = 2;

  public readonly name = "read-guard";

  private readonly files = new Map<string, ReadGuardFile>();

  public before(call: LlmToolCall): InterceptVerdict {
    if (call.name !== "read_file") return { allow: true };

    const request = this.parseRequest(call.input);

    if (request === undefined) return { allow: true };

    const file = this.files.get(request.path);

    if (file === undefined) return { allow: true };

    const active = this.coveredActive(file, request);

    if (active !== undefined) return { deny: this.activeMessage(request.path, active, file.totalLines) };

    const repeated = this.coveredRepeated(file, request);

    if (repeated !== undefined) return { deny: this.repeatedMessage(request.path, repeated, file.totalLines) };

    return { allow: true };
  }

  public after(call: LlmToolCall, result: LlmToolResult): LlmToolResult {
    if (call.name !== "read_file" || result.isError) return result;

    const output: unknown = result.output;

    if (typeof output !== "object" || output === null) return result;

    const rawPath: unknown = Reflect.get(output, "path");
    const from: unknown = Reflect.get(output, "start_line");
    const to: unknown = Reflect.get(output, "end_line");
    const total: unknown = Reflect.get(output, "total_lines");

    if (typeof rawPath !== "string" || !Number.isSafeInteger(from) || !Number.isSafeInteger(to)) return result;

    const span: LineSpan = { from: from as number, to: to as number };

    if (span.from < 1 || span.to < span.from) return result;

    const path = this.normalizePath(rawPath);
    const file = this.entry(path);

    if (Number.isSafeInteger(total) && (total as number) >= 0) file.totalLines = total as number;

    file.activeSpans.push(span);
    file.sessionSpans.push(span);

    const request = this.parseRequest(call.input);

    if (request !== undefined && request.end === undefined) {
      file.activeOpenStarts.set(request.start, span);

      const previous = file.sessionOpenCounts.get(request.start);

      file.sessionOpenCounts.set(request.start, { count: (previous?.count ?? 0) + 1, span });
    }

    return result;
  }

  public onCompaction(): void {
    for (const file of this.files.values()) {
      file.activeSpans.length = 0;
      file.activeOpenStarts.clear();
    }
  }

  private entry(path: string): ReadGuardFile {
    let file = this.files.get(path);

    if (file === undefined) {
      file = {
        totalLines: undefined,
        activeSpans: [],
        activeOpenStarts: new Map(),
        sessionSpans: [],
        sessionOpenCounts: new Map(),
      };

      this.files.set(path, file);
    }

    return file;
  }

  private coveredActive(file: ReadGuardFile, request: ReadRequest): LineSpan | undefined {
    if (request.end === undefined) {
      const open = file.activeOpenStarts.get(request.start);

      if (open !== undefined) return open;
    }

    const span = this.effectiveSpan(file, request);

    if (span === undefined) return undefined;

    return this.minCoverage(file.activeSpans, span) >= 1 ? span : undefined;
  }

  private coveredRepeated(file: ReadGuardFile, request: ReadRequest): LineSpan | undefined {
    if (request.end === undefined) {
      const open = file.sessionOpenCounts.get(request.start);

      if (open !== undefined && open.count >= ReadGuard.MAX_SESSION_READS) return open.span;
    }

    const span = this.effectiveSpan(file, request);

    if (span === undefined) return undefined;

    return this.minCoverage(file.sessionSpans, span) >= ReadGuard.MAX_SESSION_READS ? span : undefined;
  }

  private effectiveSpan(file: ReadGuardFile, request: ReadRequest): LineSpan | undefined {
    if (request.end !== undefined) {
      const to =
        file.totalLines !== undefined && file.totalLines > 0 ? Math.min(request.end, file.totalLines) : request.end;

      return request.start <= to ? { from: request.start, to } : undefined;
    }

    if (file.totalLines === undefined || file.totalLines < 1 || request.start > file.totalLines) return undefined;

    return {
      from: request.start,
      to: Math.min(file.totalLines, request.start + ToolLimits.READ_FILE_MAX_LINES - 1),
    };
  }

  private minCoverage(spans: readonly LineSpan[], target: LineSpan): number {
    if (spans.length === 0) return 0;

    const deltas = new Map<number, number>();
    const points = new Set<number>([target.from, target.to + 1]);

    for (const span of spans) {
      if (span.to < target.from || span.from > target.to) continue;

      const start = Math.max(span.from, target.from);
      const end = Math.min(span.to, target.to) + 1;

      deltas.set(start, (deltas.get(start) ?? 0) + 1);
      deltas.set(end, (deltas.get(end) ?? 0) - 1);
      points.add(start);
      points.add(end);
    }

    const ordered = [...points].sort((one, other) => one - other);
    let running = 0;
    let lowest = Number.POSITIVE_INFINITY;

    for (let index = 0; index < ordered.length - 1; index++) {
      const point = ordered[index] as number;

      running += deltas.get(point) ?? 0;

      if (running < lowest) lowest = running;
      if (lowest === 0) return 0;
    }

    return lowest === Number.POSITIVE_INFINITY ? 0 : lowest;
  }

  private activeMessage(path: string, span: LineSpan, totalLines: number | undefined): string {
    const next = totalLines !== undefined && span.to < totalLines ? ` or start at line ${span.to + 1}` : "";

    return `already read: lines ${span.from}-${span.to} of ${path} are already in this session; reuse that text${next}`;
  }

  private repeatedMessage(path: string, span: LineSpan, totalLines: number | undefined): string {
    const next = totalLines !== undefined && span.to < totalLines ? ` or start at line ${span.to + 1}` : "";

    return `already read: lines ${span.from}-${span.to} of ${path} were already read multiple times in this session; move on${next}`;
  }

  private parseRequest(input: unknown): ReadRequest | undefined {
    if (typeof input !== "object" || input === null) return undefined;

    const rawPath: unknown = Reflect.get(input, "path");
    const rawStart: unknown = Reflect.get(input, "start_line");
    const rawEnd: unknown = Reflect.get(input, "end_line");

    if (typeof rawPath !== "string" || rawPath.trim() === "") return undefined;

    if (rawStart !== undefined && (!Number.isSafeInteger(rawStart) || (rawStart as number) < 1)) return undefined;

    if (rawEnd !== undefined && (!Number.isSafeInteger(rawEnd) || (rawEnd as number) < 1)) return undefined;

    const start = (rawStart as number | undefined) ?? 1;
    const end = rawEnd as number | undefined;

    if (end !== undefined && end < start) return undefined;

    return { path: this.normalizePath(rawPath), start, ...(end === undefined ? {} : { end }) };
  }

  private normalizePath(path: string): string {
    return posix.normalize(path.replaceAll("\\", "/")).replace(/^(?:\.\/)+/, "");
  }
}
