import type { SkippedFile } from "../../layer/change/types/change.ts";
import { cut, shortLine, terminalLine } from "../../text/text-utils.ts";
import type { CutText } from "../../text/types/text.ts";
import { DiffCuts } from "./DiffCuts.ts";
import { ReviewerContext } from "./ReviewerContext.ts";
import type {
  CandidateCheck,
  CandidateFile,
  CandidateLines,
  CommentListBlock,
  DiscussedFinding,
  ListBlock,
  ReviewComment,
  UnreadDiff,
} from "./types/review.ts";

/** `undefined` for a path that is empty, absolute, names a folder or leaves the repository. */
export function normalizeFindingPath(raw: string): string | undefined {
  let path = raw.replaceAll("\\", "/");

  while (path.startsWith("./")) path = path.slice(2);

  path = path.replace(/\/{2,}/g, "/");

  if (path === "" || path.startsWith("/") || path.endsWith("/") || /[\0\n\r]/.test(path)) return undefined;
  if (path.split("/").some((part) => part === "." || part === "..")) return undefined;

  return path;
}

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

export function reviewerDiffCutAt(patch: string, limit = ReviewerContext.SPEC.MAX_PATCH_CHARS): number | undefined {
  return cut(patch, limit).cut ? limit : undefined;
}

export function discussedBlock(known: readonly DiscussedFinding[]): ListBlock {
  const spec = ReviewerContext.SPEC;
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

/** The known findings of each file, in the order given; a path that is no path of the repository stays as it is. */
export function knownByFile(known: readonly DiscussedFinding[]): ReadonlyMap<string, readonly DiscussedFinding[]> {
  return Map.groupBy(known, (item) => normalizeFindingPath(item.file) ?? item.file);
}

/** The changed files with known findings, each with its count; `omitted` counts those over the limit. */
export function knownFilesBlock(known: readonly DiscussedFinding[], changedFiles: readonly string[]): ListBlock {
  const spec = ReviewerContext.SPEC;
  const byFile = knownByFile(known);
  const changed = changedFiles.filter((file) => byFile.has(file));
  const lines: string[] = [];
  let size = 0;

  for (const file of changed) {
    if (lines.length >= spec.MAX_DISCUSSED_ITEMS) break;

    const line = `- ${terminalLine(file)}: ${byFile.get(file)?.length}`;

    if (size + line.length + 1 > spec.MAX_DISCUSSED_CHARS) break;

    lines.push(line);
    size += line.length + 1;
  }

  return { text: lines.length === 0 ? "(none)" : lines.join("\n"), omitted: changed.length - lines.length };
}

/**
 * The comments as threads, a reply under the comment it answers. Over the count or the character limit the newest
 * comments are kept; a text over its own limit is cut, and its line says so.
 */
export function commentsBlock(comments: readonly ReviewComment[]): CommentListBlock {
  const spec = ReviewerContext.SPEC;
  const order = [...comments.keys()];
  const newestFirst = order.toSorted((a, b) => commentOrder(comments, b, a));
  const kept = new Set<number>();
  let size = 0;
  let cutTexts = 0;

  for (const index of newestFirst) {
    const comment = comments[index] as ReviewComment;

    if (kept.size >= spec.MAX_COMMENTS) break;

    const added =
      commentLines(comment, comment.replyTo === null ? "" : "  ").join("\n").length + (kept.size > 0 ? 1 : 0);

    if (size + added > spec.MAX_COMMENTS_CHARS) break;

    kept.add(index);
    size += added;

    if (commentText(comment).cut) cutTexts++;
  }

  const shown = order.filter((index) => kept.has(index)).toSorted((a, b) => commentOrder(comments, a, b));
  const roots = shown.map((index) => comments[index] as ReviewComment).filter((comment) => comment.replyTo === null);
  const lines: string[] = [];

  for (const index of shown) {
    const comment = comments[index] as ReviewComment;

    if (roots.some((root) => answers(comment, root))) continue;

    lines.push(...commentLines(comment, ""));

    if (comment.replyTo !== null) continue;

    for (const replyIndex of shown) {
      const reply = comments[replyIndex] as ReviewComment;

      if (answers(reply, comment)) lines.push(...commentLines(reply, "  "));
    }
  }

  return {
    text: lines.length === 0 ? "(none)" : lines.join("\n"),
    omitted: comments.length - kept.size,
    total: comments.length,
    cut: cutTexts,
  };
}

/** GitHub numbers line comments and general comments apart, so an equal id alone does not make a thread. */
function answers(reply: ReviewComment, comment: ReviewComment): boolean {
  return reply.replyTo === comment.id && (reply.file === null) === (comment.file === null);
}

function commentOrder(comments: readonly ReviewComment[], a: number, b: number): number {
  return commentTime(comments[a]) - commentTime(comments[b]) || a - b;
}

function commentTime(comment: ReviewComment | undefined): number {
  const time = Date.parse(comment?.createdAt ?? "");

  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

function commentText(comment: ReviewComment): CutText {
  return cut(comment.text.replace(/\r\n?/g, "\n").trimEnd(), ReviewerContext.SPEC.MAX_COMMENT_CHARS);
}

function commentLines(comment: ReviewComment, indent: string): string[] {
  const text = commentText(comment);
  const body = text.text === "" ? ["(empty)"] : text.text.split("\n");

  return [
    `${indent}- ${commentHeader(comment, text.cut)}:`,
    ...body.map((line) => (line === "" ? `${indent}  >` : `${indent}  > ${line}`)),
  ];
}

function commentHeader(comment: ReviewComment, cutText: boolean): string {
  const author = comment.own
    ? "Kerpeten"
    : comment.author === null
      ? "an unknown user"
      : `user ${JSON.stringify(shortLine(comment.author, 100))}`;

  const reply = comment.replyTo === null ? "" : `, a reply to comment ${shortLine(comment.replyTo, 100)}`;
  const place = comment.file === null ? "" : `, on ${shortLine(comment.file, 500)}${commentPlace(comment)}`;

  const commit =
    comment.commit === null ? "" : `${comment.file === null ? "," : ""} at commit ${shortLine(comment.commit, 12)}`;

  const cutNote = cutText ? `, its text cut at ${ReviewerContext.SPEC.MAX_COMMENT_CHARS} characters` : "";

  return `comment ${shortLine(comment.id, 100)} by ${author}${reply}${place}${commit}${cutNote}`;
}

function commentPlace(comment: ReviewComment): string {
  const { lines } = comment;

  const span =
    lines === null ? "" : lines.from === lines.to ? ` line ${lines.from}` : ` lines ${lines.from}-${lines.to}`;

  const side = lines !== null && comment.oldSide ? " of the old side" : "";

  return `${span}${side}`;
}

export function changedFilesBlock(files: readonly string[]): ListBlock {
  const spec = ReviewerContext.SPEC;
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
  const spec = ReviewerContext.SPEC;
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
 * What of `patch` lies past the character `at`: the new-side span of the file at the head commit that is not shown
 * whole, and whether a removed line, or a line that is no line of the file, is past the cut.
 */
export function unreadDiff(patch: string, at: number): UnreadDiff {
  let offset = 0;
  let next = 0;
  let inHunk = false;
  let from: number | undefined;
  let to: number | undefined;
  let removedLines = false;
  let metaLines = false;

  for (const line of patch.split("\n")) {
    const start = offset;

    offset += line.length + 1;

    const shown = start + line.length <= at;
    const header = DiffCuts.HUNK.exec(line);

    if (header !== null) {
      next = Number(header[1]);
      inHunk = true;

      continue;
    }

    if (line.startsWith("diff --git ")) inHunk = false;

    const removed = inHunk && line.startsWith("-");
    const newSide = inHunk && (line.startsWith("+") || line.startsWith(" "));

    if (removed && !shown) removedLines = true;

    if (!removed && !newSide && line !== "" && !shown) metaLines = true;

    if (!newSide) continue;

    if (!shown) {
      from ??= next;
      to = next;
    }

    next++;
  }

  return { lines: from === undefined || to === undefined ? undefined : { from, to }, removedLines, metaLines };
}
