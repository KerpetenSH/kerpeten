import { contextSpec } from "@kerpetensh/harness-kit";
import type { SkippedFile } from "../../layer/change/types/change.ts";
import { cut, shortLine, terminalLine } from "../../text/text-utils.ts";
import { DiffCuts } from "./DiffCuts.ts";
import { ReviewerContext } from "./ReviewerContext.ts";
import type {
  CandidateCheck,
  CandidateFile,
  CandidateLines,
  DiscussedFinding,
  ListBlock,
  UnreadDiff,
} from "./types/review.ts";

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

/**
 * The limit the diff `patch` is cut at in the reviewer's input, or `undefined` when the whole diff fits. The part
 * after the limit is not in the input, so a review of such a diff did not read all of it.
 */
export function reviewerDiffCutAt(patch: string): number | undefined {
  const max = contextSpec(ReviewerContext).MAX_PATCH_CHARS;

  return cut(patch, max).cut ? max : undefined;
}

export function discussedBlock(known: readonly DiscussedFinding[]): ListBlock {
  const spec = contextSpec(ReviewerContext);
  const lines: string[] = [];
  let size = 0;

  for (const item of known) {
    if (lines.length >= spec.MAX_DISCUSSED_ITEMS) break;

    const reason = item.reason === undefined ? "" : ` (marked as not a defect: ${shortLine(item.reason, 500)})`;
    const line = `- known: ${shortLine(item.file, 500)}: ${shortLine(item.title, 500)}${reason}`;

    if (size + line.length + 1 > spec.MAX_DISCUSSED_CHARS) break;

    lines.push(line);
    size += line.length + 1;
  }

  return { text: lines.length === 0 ? "(none)" : lines.join("\n"), omitted: known.length - lines.length };
}

export function changedFilesBlock(files: readonly string[]): ListBlock {
  const spec = contextSpec(ReviewerContext);
  const lines: string[] = [];
  let size = 0;

  for (const file of files) {
    if (lines.length >= spec.MAX_CHANGED_FILES) break;

    const added = lines.length === 0 ? file.length : file.length + 1;

    if (size + added > spec.MAX_CHANGED_FILES_CHARS) break;

    lines.push(file);
    size += added;
  }

  return { text: lines.length === 0 ? "(none)" : lines.join("\n"), omitted: files.length - lines.length };
}

export function skippedFilesBlock(files: readonly SkippedFile[]): ListBlock {
  const spec = contextSpec(ReviewerContext);
  const lines: string[] = [];
  let size = 0;

  for (const file of files) {
    if (lines.length >= spec.MAX_SKIPPED_FILES) break;

    const line = `${terminalLine(file.path)} (${file.rule})`;
    const added = lines.length === 0 ? line.length : line.length + 1;

    if (size + added > spec.MAX_SKIPPED_FILES_CHARS) break;

    lines.push(line);
    size += added;
  }

  return { text: lines.length === 0 ? "(none)" : lines.join("\n"), omitted: files.length - lines.length };
}

/**
 * What of the diff `patch` lies past the character `at`, where it is cut: the span of the file at the head commit
 * from the first new-side line that is not shown whole to the last new-side line of the diff, and whether a removed
 * line is past the cut. A context line and an added line are on the new side; a line is shown whole when its text
 * ends before `at`.
 */
export function unreadDiff(patch: string, at: number): UnreadDiff {
  let offset = 0;
  let next = 0;
  let inHunk = false;
  let from: number | undefined;
  let to: number | undefined;
  let removedLines = false;

  for (const line of patch.split("\n")) {
    const start = offset;

    offset += line.length + 1;

    const header = DiffCuts.HUNK.exec(line);

    if (header !== null) {
      next = Number(header[1]);
      inHunk = true;

      continue;
    }

    if (line.startsWith("diff --git ")) inHunk = false;

    if (!inHunk) continue;

    const shown = start + line.length <= at;

    if (line.startsWith("-") && !shown) removedLines = true;

    if (!line.startsWith("+") && !line.startsWith(" ")) continue;

    if (!shown) {
      from ??= next;
      to = next;
    }

    next++;
  }

  return { lines: from === undefined || to === undefined ? undefined : { from, to }, removedLines };
}
