import type { CandidateCheck, CandidateFile, CandidateLines } from "./types/review.ts";

/**
 * The path of a finding in the form the repository's files are named by: forward slashes, no `./` and no doubled
 * slash; `undefined` for a path that is empty, absolute, names a folder or leaves the repository.
 */
export function normalizeFindingPath(raw: string): string | undefined {
  let path = raw.replaceAll("\\", "/");

  while (path.startsWith("./")) path = path.slice(2);

  path = path.replace(/\/{2,}/g, "/");

  if (path === "" || path.startsWith("/") || path.endsWith("/") || /[\0\n\r]/.test(path)) return undefined;
  if (path.split("/").some((part) => part === "." || part === "..")) return undefined;

  return path;
}

/**
 * Whether a finding's line range fits `lines`, the lines of its file: kept, cut to at most `maxLines` lines, or
 * dropped with the reason.
 */
export function checkCandidate<F extends CandidateLines>(
  finding: F,
  lines: CandidateFile,
  maxLines: number,
): CandidateCheck<F> {
  if (lines === "missing") return { kind: "drop", reason: "no_file" };
  if (lines === "unreadable") return { kind: "drop", reason: "unreadable_file" };

  const { start_line: start, end_line: end } = finding;

  if (end < start) return { kind: "drop", reason: "bad_range" };
  if (end > lines.length) return { kind: "drop", reason: "line_outside" };

  const last = Math.min(end, start + maxLines - 1);

  if (lines.slice(start - 1, last).every((line) => line.trim() === "")) return { kind: "drop", reason: "blank_range" };

  return { kind: "keep", finding: last === end ? finding : { ...finding, end_line: last }, clipped: last !== end };
}
