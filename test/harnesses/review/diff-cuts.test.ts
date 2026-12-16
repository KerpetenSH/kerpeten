import { describe, expect, test } from "bun:test";
import { ReadPages } from "../../../src/harnesses/review/ReadPages.ts";
import { unreadDiff } from "../../../src/harnesses/review/review-utils.ts";

const PATCH = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1111111..2222222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,3 +1,3 @@",
  " one",
  "-two",
  "+TWO",
  " three",
  "@@ -10,2 +10,3 @@",
  " ten",
  "+ten and a half",
  "-eleven",
  " twelve",
  "",
].join("\n");

function at(text: string): number {
  return PATCH.indexOf(text);
}

describe("diff cuts: what a cut diff leaves out", () => {
  test("the span runs from the first new-side line not shown whole to the last new-side line of the diff", () => {
    expect(unreadDiff(PATCH, at("+TWO") + 2)).toEqual({
      lines: { from: 2, to: 12 },
      removedLines: true,
      metaLines: false,
    });

    expect(unreadDiff(PATCH, at("+TWO") + 4)).toEqual({
      lines: { from: 3, to: 12 },
      removedLines: true,
      metaLines: false,
    });

    expect(unreadDiff(PATCH, at("@@ -10"))).toEqual({
      lines: { from: 10, to: 12 },
      removedLines: true,
      metaLines: false,
    });
  });

  test("a removed line past the cut is reported, and a cut part of removed lines alone has no span", () => {
    expect(unreadDiff(PATCH, at("-two") + 1)).toEqual({
      lines: { from: 2, to: 12 },
      removedLines: true,
      metaLines: false,
    });

    const deleted = ["diff --git a/x b/x", "--- a/x", "+++ /dev/null", "@@ -1,3 +0,0 @@", "-a", "-b", "-c", ""].join(
      "\n",
    );

    expect(unreadDiff(deleted, deleted.indexOf("-b"))).toEqual({
      lines: undefined,
      removedLines: true,
      metaLines: false,
    });
  });

  test("a cut after the last line leaves nothing out", () => {
    expect(unreadDiff(PATCH, PATCH.length)).toEqual({ lines: undefined, removedLines: false, metaLines: false });
  });

  test("the header lines of a later file are no lines of a hunk, and hidden they are reported", () => {
    const two = `${PATCH}diff --git a/src/b.ts b/src/b.ts\n--- a/src/b.ts\n+++ b/src/b.ts\n@@ -5 +5 @@\n-x\n+y\n`;

    expect(unreadDiff(two, at(" twelve") + 7)).toEqual({
      lines: { from: 5, to: 5 },
      removedLines: true,
      metaLines: true,
    });
  });

  test("a hidden no-newline marker is reported, though the cut hides no line of the file", () => {
    const marked = `${PATCH}\\ No newline at end of file\n`;
    const marker = marked.indexOf("\\ No newline");

    expect(unreadDiff(marked, marker + 5)).toEqual({ lines: undefined, removedLines: false, metaLines: true });
    expect(unreadDiff(marked, marked.length - 1)).toEqual({ lines: undefined, removedLines: false, metaLines: false });
  });
});

describe("read pages: the lines a session read", () => {
  function read(path: string, from: number, to: number, isError = false) {
    return { id: "x", name: "read_file", output: { path, start_line: from, end_line: to }, isError };
  }

  test("pages that meet or overlap cover a span; a gap, another file, a failed call or another tool does not", () => {
    const pages = new ReadPages();

    pages.record(read("src/a.ts", 1, 2000));
    pages.record(read("src/a.ts", 2001, 4000));
    pages.record(read("src/a.ts", 3500, 5000));
    pages.record(read("src/b.ts", 5001, 9000));
    pages.record(read("src/a.ts", 5001, 9000, true));

    pages.record({
      id: "y",
      name: "grep",
      output: { path: "src/a.ts", start_line: 5001, end_line: 9000 },
      isError: false,
    });

    pages.record({ id: "z", name: "read_file", output: "no object", isError: false });

    expect(pages.covers("src/a.ts", { from: 1500, to: 5000 })).toBe(true);
    expect(pages.covers("src/a.ts", { from: 1500, to: 5001 })).toBe(false);
    expect(pages.covers("src/b.ts", { from: 5000, to: 6000 })).toBe(false);
    expect(pages.covers("src/c.ts", { from: 1, to: 1 })).toBe(false);
  });

  test("the list names each file once with the spans of lines read, joined where they touch, and counts the files past its limit", () => {
    const pages = new ReadPages();

    expect(pages.list()).toBe("(none)");

    pages.record(read("src/a.ts", 300, 420));
    pages.record(read("src/a.ts", 1, 100));
    pages.record(read("src/a.ts", 101, 200));
    pages.record(read("src/a.ts", 150, 180));
    pages.record(read("src/b.ts", 5, 9));

    expect(pages.list()).toBe("- src/a.ts: lines 1-200, 300-420\n- src/b.ts: lines 5-9");

    for (let index = 0; index < ReadPages.LISTED_FILES; index++) pages.record(read(`src/more-${index}.ts`, 1, 2));

    const lines = pages.list().split("\n");

    expect(lines.length).toBe(ReadPages.LISTED_FILES + 1);
    expect(lines.at(-1)).toBe("- and 2 more files");
  });

  test("a line read_file cut at its line limit is not read whole, so no span holding it is covered", () => {
    const pages = new ReadPages();

    pages.record({
      id: "x",
      name: "read_file",
      output: { path: "src/a.ts", start_line: 1, end_line: 2000, cut_lines: [1500] },
      isError: false,
    });

    pages.record(read("src/a.ts", 1500, 1500));

    expect(pages.covers("src/a.ts", { from: 1, to: 1499 })).toBe(true);
    expect(pages.covers("src/a.ts", { from: 1501, to: 2000 })).toBe(true);
    expect(pages.covers("src/a.ts", { from: 1, to: 2000 })).toBe(false);
    expect(pages.covers("src/a.ts", { from: 1500, to: 1500 })).toBe(false);

    pages.record({
      id: "y",
      name: "read_file",
      output: { path: "src/b.ts", start_line: 1, end_line: 10, cut_lines: "3" },
      isError: false,
    });

    expect(pages.covers("src/b.ts", { from: 1, to: 2 })).toBe(false);
  });
});
