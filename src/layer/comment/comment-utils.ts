import { oneLine } from "../../text/text-utils.ts";
import { CommentMarker } from "./CommentMarker.ts";
import { SafeMarkdown } from "./SafeMarkdown.ts";
import type { CodeFence } from "./types/comment.ts";

/** The marker of a line comment for the finding at lines `startLine` to `endLine` of `file`, reviewed at `headSha`. */
export function findingCommentMarker(headSha: string, file: string, startLine: number, endLine: number): CommentMarker {
  return new CommentMarker({ kind: "finding", version: CommentMarker.VERSION, headSha, file, startLine, endLine });
}

/** The marker of the summary comment of a merge request whose last reviewed commit is `headSha`. */
export function summaryCommentMarker(headSha: string): CommentMarker {
  return new CommentMarker({ kind: "summary", version: CommentMarker.VERSION, headSha });
}

/** The marker that ends `text`, or `undefined` when its last line that is not empty is no marker. */
export function readCommentMarker(text: string): CommentMarker | undefined {
  const line = text.split(CommentMarker.LINE_END).findLast((candidate) => candidate.trim() !== "");

  if (line === undefined) return undefined;

  const summary = CommentMarker.SUMMARY.exec(line);

  if (summary !== null) return summaryCommentMarker(summary[1] ?? "");

  const finding = CommentMarker.FINDING.exec(line);

  if (finding === null) return undefined;

  const file = decodedMarkerPath(finding[2] ?? "");
  const startLine = Number(finding[3]);
  const endLine = Number(finding[4]);

  if (file === undefined || startLine > endLine) return undefined;

  return findingCommentMarker(finding[1] ?? "", file, startLine, endLine);
}

/** The path a marker holds, or `undefined` when it is not the base64url the writer writes for a path. */
function decodedMarkerPath(encoded: string): string | undefined {
  const bytes = Buffer.from(encoded, "base64url");

  if (bytes.length === 0 || bytes.toString("base64url") !== encoded) return undefined;

  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

/** `text`, of one or more lines that starts at the start of a line, made safe as `SafeMarkdown` describes. */
export function safeBlock(text: string): string {
  const lines: string[] = [];
  const written = plainText(text).split("\n");
  const cells = written.some((line) => SafeMarkdown.UNDER_TABLE_HEAD.test(line));
  let fence: CodeFence | undefined;

  for (const line of written) {
    if (fence === undefined) {
      fence = openingFence(line);
      lines.push(fence === undefined ? safeInline(line, cells, true) : line.slice(fence.indent));
    } else {
      const shown = unindented(line, fence.indent);
      const closed = closesFence(shown, fence);

      lines.push(closed ? shown.trim() : shown);

      if (closed) fence = undefined;
    }
  }

  if (fence !== undefined) lines.push(fence.char.repeat(fence.length));

  return lines.join("\n");
}

/**
 * Text for a place inside a line, such as a title: brought to one line, with no code block, and safe at its two
 * ends, so marks written right before and after it keep their meaning.
 */
export function safeLine(text: string): string {
  return bounded(safeInline(oneLine(plainText(text))));
}

/** Text as a code span on one line, whatever backticks it holds. */
export function safeCode(text: string): string {
  const line = oneLine(plainText(text));

  if (line === "") return "";

  const longest = (line.match(SafeMarkdown.BACKTICKS) ?? []).reduce((length, run) => Math.max(length, run.length), 0);
  const ticks = "`".repeat(longest + 1);
  const pad = line.startsWith("`") || line.endsWith("`") ? " " : "";

  return `${ticks}${pad}${line}${pad}${ticks}`;
}

function plainText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replaceAll("\0", "�");
}

function openingFence(line: string): CodeFence | undefined {
  const match = SafeMarkdown.OPENING_FENCE.exec(line);

  if (match === null) return undefined;

  const [, indent = "", run = "", info = ""] = match;
  const char = run.charAt(0);

  if (char === "`" && info.includes("`")) return undefined;

  return { char, length: run.length, indent: indent.length };
}

function closesFence(line: string, fence: CodeFence): boolean {
  const run = line.replace(/^ {0,3}/, "").replace(/[ \t]+$/, "");

  return run.length >= fence.length && run === fence.char.repeat(run.length);
}

function unindented(line: string, indent: number): string {
  let spaces = 0;

  while (spaces < indent && (line.charAt(spaces) === " " || line.charAt(spaces) === "\t")) spaces++;

  return line.slice(spaces);
}

/**
 * One line of text outside a code block, made safe. With `cells` the line may be a row of a table, so a code span
 * ends before the `|` that ends its cell. With `whole` the text is a line from its start, so a word that would run
 * as a quick action there is put into a code span.
 */
function safeInline(line: string, cells = false, whole = false): string {
  const parts: string[] = [];
  const indent = whole ? (matchedAt(SafeMarkdown.INDENT, line, 0) ?? "") : "";
  const action = whole ? matchedAt(SafeMarkdown.QUICK_ACTION, line, indent.length) : undefined;
  let at = 0;
  let last = "";
  let afterSpan = false;

  const text = (shown: string): void => {
    parts.push(shown);
    last = shown.charAt(shown.length - 1);
    afterSpan = false;
  };

  const span = (code: string): void => {
    parts.push(afterSpan ? SafeMarkdown.BETWEEN_SPANS : "", code);
    last = "`";
    afterSpan = true;
  };

  if (action !== undefined) {
    text(indent);
    span(`\`${action}\``);
    at = indent.length + action.length;
  }

  while (at < line.length) {
    const char = line.charAt(at);
    const next = line.charAt(at + 1);
    const escaped = char === "\\" && next !== "" && SafeMarkdown.ACTING_STARTS.includes(next);
    const struck = struckText(line, at);
    const acting = struck === undefined ? actingText(line, escaped ? at + 1 : at, last) : undefined;
    const reference = char === "&" ? matchedAt(SafeMarkdown.DECIMAL_REFERENCE, line, at) : undefined;

    if (struck !== undefined) {
      text(`~~${safeInline(struck)}~~`);
      at += struck.length + SafeMarkdown.STRUCK_MARKS;
    } else if (acting !== undefined) {
      if (!escaped && backslashesBefore(line, at) % 2 === 1) text("\\");

      span(`\`${acting}\``);
      at += acting.length + (escaped ? 1 : 0);
    } else if (char === "&" && matchedAt(SafeMarkdown.ACTING_REFERENCE, line, at) !== undefined) {
      text("\\&");
      at += 1;
    } else if (reference !== undefined) {
      text(reference);
      at += reference.length;
    } else if (char === "\\" && next !== "" && SafeMarkdown.PUNCTUATION.includes(next)) {
      text(char + next);
      at += 2;
    } else if (char === "`") {
      const length = backtickRunLength(line, at);
      const limit = cells ? cellEnd(line, at + length) : line.length;
      const close = closingBacktickRun(line, at + length, length, limit);
      const end = close < 0 ? at + length : close + length;

      if (close < 0) text("\\`".repeat(length));
      else span(line.slice(at, end));

      at = end;
    } else if (char === "<") {
      const link = SafeMarkdown.AUTOLINK.exec(line.slice(at))?.[0];
      const literal = next === "" || next === " " || next === "\t";

      text(link ?? (literal ? "<" : "\\<"));
      at += link?.length ?? 1;
    } else {
      text(char);
      at += 1;
    }
  }

  return parts.join("");
}

/**
 * The text that starts at `at` and would act on the platform when it is shown: a mention, or a reference to an
 * issue, a merge request, an epic, a label, a milestone or a snippet. `before` is the character written before it.
 * An `@` right after a letter or a digit, as in a mail address, is no mention; after anything else it is one, also
 * after a `_` or a `*`, which may be a mark that is not shown. The same holds for the short forms `GH-12` and
 * `GL-12`. A reference with a name before its `#`, `!` or `&` is taken whole from the start of the name; where the
 * name starts after a `_`, `.`, `/` or `-`, the character and its number are taken alone.
 */
function actingText(line: string, at: number, before: string): string | undefined {
  const char = line.charAt(at);

  if (char === "@") {
    return isAsciiWord(before) ? undefined : matchedAt(SafeMarkdown.MENTION, line, at);
  }

  if (char === "#") return matchedAt(SafeMarkdown.ISSUE, line, at);

  if (char === "!") return matchedAt(SafeMarkdown.MERGE_REQUEST, line, at);

  if (char === "&") return matchedAt(SafeMarkdown.EPIC, line, at);

  if (char === "$") return matchedAt(SafeMarkdown.SNIPPET, line, at);

  if (char === "%") return matchedAt(SafeMarkdown.MILESTONE, line, at);

  if (char === "[") return matchedAt(SafeMarkdown.BRACKETED, line, at);

  if (char === "~") return matchedAt(SafeMarkdown.LABEL, line, at);

  if (!isAsciiWord(char) || isAsciiWord(before)) return undefined;

  const short = matchedAt(SafeMarkdown.SHORT_ISSUE, line, at);

  if (short !== undefined) return short;

  if (before !== "" && SafeMarkdown.NAME_MARKS.includes(before)) return undefined;

  return matchedAt(SafeMarkdown.NAMED_ISSUE, line, at) ?? matchedAt(SafeMarkdown.NAMED_NUMBER, line, at);
}

/**
 * The text between two `~~` when struck text starts at `at`, or `undefined`. Only text that a renderer strikes for
 * sure is taken for it: it starts and ends with a letter or a digit and holds no mark that could end it early or
 * reach across its end, and neither `~~` is part of a longer run. Any other `~~` is text, and a name after it is
 * taken for a label.
 */
function struckText(line: string, at: number): string | undefined {
  if (line.charAt(at) !== "~" || line.charAt(at - 1) === "~") return undefined;

  SafeMarkdown.STRUCK.lastIndex = at;

  return SafeMarkdown.STRUCK.exec(line)?.[1];
}

/** Whether `char` is an ASCII letter or digit. */
function isAsciiWord(char: string): boolean {
  const code = char.charCodeAt(0);

  return (
    (code >= SafeMarkdown.DIGIT_0 && code <= SafeMarkdown.DIGIT_9) ||
    (code >= SafeMarkdown.UPPER_A && code <= SafeMarkdown.UPPER_Z) ||
    (code >= SafeMarkdown.LOWER_A && code <= SafeMarkdown.LOWER_Z)
  );
}

/** What `pattern`, which matches at one place only, finds at the place `at` of the line. */
function matchedAt(pattern: RegExp, line: string, at: number): string | undefined {
  pattern.lastIndex = at;

  return pattern.exec(line)?.[0];
}

/**
 * The line with its two ends made safe for marks beside it: a first character that could join a mark before it and
 * a last one that could join a mark after it get a backslash, and a backslash that would escape what follows gets a
 * second one.
 */
function bounded(line: string): string {
  const start = SafeMarkdown.JOINS_BEFORE.includes(line.charAt(0)) && line !== "" ? `\\${line}` : line;

  if (backslashesBefore(start, start.length) % 2 === 1) return `${start}\\`;

  const last = start.charAt(start.length - 1);
  const escaped = backslashesBefore(start, start.length - 1) % 2 === 1;

  if (start === "" || escaped || !SafeMarkdown.JOINS_AFTER.includes(last)) return start;

  return `${start.slice(0, -1)}\\${last}`;
}

/** How many backslashes stand in a row right before the place `end` of the line. */
function backslashesBefore(line: string, end: number): number {
  let at = end;

  while (at > 0 && line.charAt(at - 1) === "\\") at--;

  return end - at;
}

function backtickRunLength(line: string, from: number): number {
  let end = from;

  while (line.charAt(end) === "`") end++;

  return end - from;
}

/**
 * Where the cell of a table that holds the place `from` of the line ends: at the next `|` that no backslash
 * escapes, or at the end of the line. A `|` is escaped when the backslashes right before it are odd in number.
 */
function cellEnd(line: string, from: number): number {
  let at = line.indexOf(SafeMarkdown.CELL_END, from);

  while (at >= 0 && backslashesBefore(line, at) % 2 === 1) {
    at = line.indexOf(SafeMarkdown.CELL_END, at + 1);
  }

  return at < 0 ? line.length : at;
}

/**
 * Where the next run of exactly `length` backticks starts at or after `from` and before `limit`, or -1 when the
 * line has none there.
 */
function closingBacktickRun(line: string, from: number, length: number, limit: number): number {
  let at = line.indexOf("`", from);

  while (at >= 0 && at < limit) {
    const run = backtickRunLength(line, at);

    if (run === length) return at;

    at = line.indexOf("`", at + run);
  }

  return -1;
}
