import type { DiffResult } from "../../../src/capability/git/types/git.ts";
import type { ChangeFilterLists } from "../../../src/layer/change/types/change.ts";

export const NO_LISTS: ChangeFilterLists = { ignore: [], include: [] };

export function textSection(path: string): string {
  return [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `--- a/${path}`,
    `+++ b/${path}`,
    "@@ -1 +1 @@",
    "-old",
    "+new",
    "",
  ].join("\n");
}

export function binarySection(path: string): string {
  return [
    `diff --git a/${path} b/${path}`,
    "index 1111111..2222222 100644",
    `Binary files a/${path} and b/${path} differ`,
    "",
  ].join("\n");
}

export function deletedSection(path: string): string {
  return [
    `diff --git a/${path} b/${path}`,
    "deleted file mode 100644",
    "index 1111111..0000000",
    `--- a/${path}`,
    "+++ /dev/null",
    "@@ -1 +0,0 @@",
    "-old",
    "",
  ].join("\n");
}

export function linkSection(path: string, target: string): string {
  return [
    `diff --git a/${path} b/${path}`,
    "new file mode 120000",
    "index 0000000..2222222",
    "--- /dev/null",
    `+++ b/${path}`,
    "@@ -0,0 +1 @@",
    `+${target}`,
    "\\ No newline at end of file",
    "",
  ].join("\n");
}

export function renameSection(from: string, to: string): string {
  return [`diff --git a/${from} b/${to}`, "similarity index 100%", `rename from ${from}`, `rename to ${to}`, ""].join(
    "\n",
  );
}

export function textDiff(paths: readonly string[]): DiffResult {
  return {
    files: paths.map((path) => ({ status: "modified", path })),
    patch: paths.map((path) => textSection(path)).join(""),
  };
}

export function addedSection(path: string, lines: number): string {
  return [
    `diff --git a/${path} b/${path}`,
    "new file mode 100644",
    "index 0000000..2222222",
    "--- /dev/null",
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines} @@`,
    ...Array.from({ length: lines }, () => "+line"),
    "",
  ].join("\n");
}

export function addedDiff(files: Readonly<Record<string, number>>): DiffResult {
  return {
    files: Object.keys(files).map((path) => ({ status: "added", path })),
    patch: Object.entries(files)
      .map(([path, lines]) => addedSection(path, lines))
      .join(""),
  };
}
