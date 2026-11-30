import type { ChangedFile, ChangeStatus, PatchSection } from "./types/git.ts";

const STATUS: Readonly<Record<string, ChangeStatus>> = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "type_changed",
};

const ESCAPES: Readonly<Record<string, number>> = {
  a: 7,
  b: 8,
  t: 9,
  n: 10,
  v: 11,
  f: 12,
  r: 13,
  '"': 34,
  "\\": 92,
};

const REV = /^[A-Za-z0-9][A-Za-z0-9._/@{}^~+-]*$/;

const SHA = /^[0-9a-f]{40}$/;

/** Whether `value` is a full commit id: 40 lowercase hex digits. */
export function isSha(value: string): boolean {
  return SHA.test(value);
}

/** Throws when `value` is not a revision git may be given: no option, no range, no odd characters. */
export function assertRevision(value: string): void {
  if (!REV.test(value) || value.includes("..") || value.length > 255) {
    throw new Error(`not an acceptable revision: ${JSON.stringify(value)}`);
  }
}

/** The changed files of `git diff --name-status -z` output. */
export function parseNameStatus(output: string): ChangedFile[] {
  const fields = output.split("\0");

  if (fields.at(-1) === "") fields.pop();

  const files: ChangedFile[] = [];
  let i = 0;

  while (i < fields.length) {
    const code = fields[i] ?? "";
    const status = STATUS[code.charAt(0)];

    if (status === undefined) throw new Error(`unexpected git name-status entry ${JSON.stringify(code)}`);

    if (status === "renamed" || status === "copied") {
      const oldPath = fields[i + 1];
      const path = fields[i + 2];

      if (oldPath === undefined || path === undefined) throw new Error("truncated git name-status output");

      files.push({ status, path, oldPath });
      i += 3;
    } else {
      const path = fields[i + 1];

      if (path === undefined) throw new Error("truncated git name-status output");

      files.push({ status, path });
      i += 2;
    }
  }

  return files;
}

/** A path as git writes it, in C quotes when it holds unusual characters, read back to the path itself. */
export function unquotePath(raw: string): string {
  if (!raw.startsWith('"')) return raw;
  if (!raw.endsWith('"') || raw.length < 2) throw new Error(`malformed quoted path ${raw}`);

  const bytes: number[] = [];
  const body = raw.slice(1, -1);

  for (let i = 0; i < body.length; i++) {
    const point = body.codePointAt(i) ?? 0;

    if (point !== 92) {
      bytes.push(...Buffer.from(String.fromCodePoint(point), "utf8"));

      if (point > 0xffff) i++;

      continue;
    }

    const next = body[i + 1] ?? "";

    if (/[0-7]/.test(next)) {
      bytes.push(Number.parseInt(body.slice(i + 1, i + 4), 8));
      i += 3;
    } else if (ESCAPES[next] !== undefined) {
      bytes.push(ESCAPES[next]);
      i += 1;
    } else {
      throw new Error(`malformed quoted path ${raw}`);
    }
  }

  return Buffer.from(bytes).toString("utf8");
}

/** The paths of `files`, each once, sorted. */
export function changedPaths(files: readonly ChangedFile[]): string[] {
  return [...new Set(files.map((file) => file.path))].sort();
}

/**
 * Whether a patch section is of a file git calls binary: git writes a `Binary files ... differ` line in place of
 * the hunks, so the line stands before any hunk. The same words inside a hunk are a line of a text file.
 */
export function isBinary(section: PatchSection): boolean {
  for (const line of section.text.split("\n").slice(1)) {
    if (line.startsWith("@@ ")) return false;

    if (line.startsWith("Binary files ") && line.endsWith(" differ")) return true;
  }

  return false;
}
