import { LineSplitter } from "./LineSplitter.ts";
import type { CutText } from "./types/text.ts";

const RAW_CONTROL = /[\u007f-\u009f]/g;

function isControl(code: number): boolean {
  return code < 0x20 || (code >= 0x7f && code <= 0x9f);
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

export function terminalLine(text: string): string {
  return withoutControls(oneLine(text));
}

/** The lines of `text` for the terminal, each with its spaces and tabs as they are. */
export function terminalLines(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.split("\t").map(withoutControls).join("\t"));
}

function withoutControls(text: string): string {
  let shown = "";

  for (const char of text) shown += isControl(char.charCodeAt(0)) ? "�" : char;

  return shown;
}

/** `path` whole for one line of output: as it is, or as a JSON string when it holds a control character. */
export function wholePath(path: string): string {
  for (const char of path) if (isControl(char.charCodeAt(0))) return safeJson(path);

  return path;
}

export function cut(text: string, max: number): CutText {
  if (text.length <= max) return { text, cut: false };

  const end = max > 0 && isHighSurrogate(text.charCodeAt(max - 1)) ? max - 1 : max;

  return { text: text.slice(0, end), cut: true };
}

export function shortLine(text: string, max: number): string {
  return cut(oneLine(text), max).text;
}

export function safeJson(value: unknown): string {
  return JSON.stringify(value).replace(RAW_CONTROL, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

export function firstLine(text: string): string | undefined {
  return text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "");
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function utf8Text(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

export function splitLines(text: string): string[] {
  const splitter = new LineSplitter();

  return [...splitter.push(text), ...splitter.end()].map((line) => line.text);
}

/** The database of the backend holds no U+0000 and no lone surrogate, and the backend refuses a text with one. */
export function storable<T>(value: T): T {
  if (typeof value === "string") return value.toWellFormed().replaceAll("\u0000", "\uFFFD") as T;

  if (Array.isArray(value)) return value.map((item) => storable(item)) as T;

  if (typeof value !== "object" || value === null) return value;

  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, storable(item)])) as T;
}
