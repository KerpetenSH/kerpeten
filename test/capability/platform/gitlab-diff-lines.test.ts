import { describe, expect, test } from "bun:test";
import { GitLabDiffLines } from "../../../src/capability/platform/GitLabDiffLines.ts";

const TWO_HUNKS = [
  "@@ -3,6 +3,7 @@ export function one() {",
  " line 3",
  " line 4",
  " line 5",
  "+line 6 added",
  " line 6",
  " line 7",
  " line 8",
  "@@ -19,7 +20,7 @@ export function two() {",
  " line 19",
  " line 20",
  " line 21",
  "-line 22",
  "+line 22 changed",
  " line 23",
  " line 24",
  " line 25",
  "",
].join("\n");

describe("GitLab diff lines", () => {
  test("a line the change added is added, and needs no old line", () => {
    const lines = new GitLabDiffLines(TWO_HUNKS);

    expect(lines.at(6)).toEqual({ kind: "added" });
    expect(lines.at(23)).toEqual({ kind: "added" });
    expect(lines.empty).toBe(false);
  });

  test("a line the change left is unchanged, with the number it had before", () => {
    const lines = new GitLabDiffLines(TWO_HUNKS);

    expect(lines.at(3)).toEqual({ kind: "unchanged", oldLine: 3 });
    expect(lines.at(5)).toEqual({ kind: "unchanged", oldLine: 5 });
    expect(lines.at(7)).toEqual({ kind: "unchanged", oldLine: 6 });
    expect(lines.at(9)).toEqual({ kind: "unchanged", oldLine: 8 });
  });

  test("the second hunk counts from its own header, on both sides", () => {
    const lines = new GitLabDiffLines(TWO_HUNKS);

    expect(lines.at(20)).toEqual({ kind: "unchanged", oldLine: 19 });
    expect(lines.at(22)).toEqual({ kind: "unchanged", oldLine: 21 });
    expect(lines.at(24)).toEqual({ kind: "unchanged", oldLine: 23 });
    expect(lines.at(26)).toEqual({ kind: "unchanged", oldLine: 25 });
  });

  test("a line that is in no hunk is not known: before the first, between two and after the last", () => {
    const lines = new GitLabDiffLines(TWO_HUNKS);

    for (const line of [1, 2, 10, 19, 27, 9999]) expect(lines.at(line)).toBeUndefined();
  });

  test("every line of a new file is added, also one without a line end", () => {
    const lines = new GitLabDiffLines("@@ -0,0 +1,2 @@\n+first\n+second\n\\ No newline at end of file\n");

    expect([lines.at(1), lines.at(2), lines.at(3)]).toEqual([{ kind: "added" }, { kind: "added" }, undefined]);
  });

  test("a hunk without counts in its header is one line on that side", () => {
    const lines = new GitLabDiffLines("@@ -1 +1,2 @@\n export const a = 1;\n+export const b = 2;\n");

    expect([lines.at(1), lines.at(2)]).toEqual([{ kind: "unchanged", oldLine: 1 }, { kind: "added" }]);
  });

  test("the diff of a renamed file that also changed gives its lines by their new numbers", () => {
    const lines = new GitLabDiffLines("@@ -1,3 +1,4 @@\n one\n-two\n+two changed\n+two and a half\n three\n");

    expect(lines.at(1)).toEqual({ kind: "unchanged", oldLine: 1 });
    expect(lines.at(2)).toEqual({ kind: "added" });
    expect(lines.at(3)).toEqual({ kind: "added" });
    expect(lines.at(4)).toEqual({ kind: "unchanged", oldLine: 3 });
  });

  test("a file that was only renamed, a deleted file and an empty text have no line", () => {
    expect(new GitLabDiffLines("").empty).toBe(true);
    expect(new GitLabDiffLines("@@ -1,2 +0,0 @@\n-first\n-second\n").empty).toBe(true);
    expect(new GitLabDiffLines("").at(1)).toBeUndefined();
  });

  test("a line inside a hunk that is no line of a diff, and a hunk longer than its header says, are refused", () => {
    expect(() => new GitLabDiffLines("@@ -1,2 +1,2 @@\n one\nBinary files differ\n")).toThrow(
      'unexpected line inside a hunk: "Binary files differ"',
    );

    expect(() => new GitLabDiffLines("@@ -1,1 +1,2 @@\n one\n two\n")).toThrow("a hunk is longer than its header says");
  });

  test("text before the first hunk and a hunk that is cut short are read as far as they go", () => {
    const lines = new GitLabDiffLines("--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,3 +1,4 @@\n one\n+two\n");

    expect([lines.at(1), lines.at(2), lines.at(3)]).toEqual([
      { kind: "unchanged", oldLine: 1 },
      { kind: "added" },
      undefined,
    ]);
  });
});
