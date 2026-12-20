import { describe, expect, test } from "bun:test";
import { sep } from "node:path";
import type { LlmToolCall, LlmToolResult } from "@kerpetensh/harness-kit";
import { ReadGuard } from "../../../src/harnesses/review/ReadGuard.ts";

function call(input: unknown, name = "read_file"): LlmToolCall {
  return { id: "c1", name, input };
}

function readResult(
  path: string,
  startLine: number,
  endLine: number,
  totalLines: number,
  isError = false,
): LlmToolResult {
  return {
    id: "c1",
    name: "read_file",
    isError,
    output: {
      path,
      start_line: startLine,
      end_line: endLine,
      total_lines: totalLines,
      truncated: endLine < totalLines,
      content: "...",
    },
  };
}

describe("ReadGuard", () => {
  test("allows the first read and denies exact, sub-range, and union-covered re-reads in active context", () => {
    const guard = new ReadGuard();
    const first = call({ path: "src/a.ts", start_line: 1, end_line: 50 });

    expect(guard.before(first)).toEqual({ allow: true });
    guard.after(first, readResult("src/a.ts", 1, 50, 120));

    expect(guard.before(call({ path: "src/a.ts", start_line: 1, end_line: 50 }))).toEqual({
      deny: "already read: lines 1-50 of src/a.ts are already in this session; reuse that text or start at line 51",
    });

    expect(guard.before(call({ path: "src/a.ts", start_line: 10, end_line: 30 }))).toEqual({
      deny: "already read: lines 10-30 of src/a.ts are already in this session; reuse that text or start at line 31",
    });

    const second = call({ path: "src/a.ts", start_line: 51, end_line: 120 });

    expect(guard.before(second)).toEqual({ allow: true });
    guard.after(second, readResult("src/a.ts", 51, 120, 120));

    expect(guard.before(call({ path: "src/a.ts", start_line: 40, end_line: 80 }))).toEqual({
      deny: "already read: lines 40-80 of src/a.ts are already in this session; reuse that text or start at line 81",
    });

    expect(guard.before(call({ path: "src/a.ts" }))).toEqual({
      deny: "already read: lines 1-120 of src/a.ts are already in this session; reuse that text",
    });
  });

  test("normalizes dot-segment aliases on lookup, preserves literal backslashes on POSIX, and tracks symlink aliases", () => {
    const guard = new ReadGuard();
    const first = call({ path: "./src//sub/../a.ts", start_line: 1, end_line: 40 });

    expect(guard.before(first)).toEqual({ allow: true });
    guard.after(first, readResult("src/a.ts", 1, 40, 100));

    expect(guard.before(first)).toEqual({
      deny: "already read: lines 1-40 of src/a.ts are already in this session; reuse that text or start at line 41",
    });

    expect(guard.before(call({ path: "src/a.ts", start_line: 30, end_line: 80 }))).toEqual({ allow: true });

    if (sep === "/") {
      expect(guard.before(call({ path: "src\\a.ts", start_line: 1, end_line: 40 }))).toEqual({ allow: true });
    }

    const link = call({ path: "alias.ts", start_line: 1, end_line: 20 });

    expect(guard.before(link)).toEqual({ allow: true });
    guard.after(link, readResult("src/target.ts", 1, 20, 20));

    expect(guard.before(link)).toEqual({
      deny: "already read: lines 1-20 of src/target.ts are already in this session; reuse that text",
    });
  });

  test("denies repeated open-ended and bounded truncated reads and allows continuing past the truncated line", () => {
    const guard = new ReadGuard();
    const open = call({ path: "src/big.ts" });

    expect(guard.before(open)).toEqual({ allow: true });
    guard.after(open, readResult("src/big.ts", 1, 200, 5000));

    expect(guard.before(call({ path: "src/big.ts" }))).toEqual({
      deny: "already read: lines 1-200 of src/big.ts are already in this session; reuse that text or start at line 201",
    });

    expect(guard.before(call({ path: "src/big.ts", start_line: 201 }))).toEqual({ allow: true });

    const overPage = call({ path: "src/huge.ts", start_line: 1, end_line: 3000 });

    expect(guard.before(overPage)).toEqual({ allow: true });
    guard.after(overPage, readResult("src/huge.ts", 1, 2000, 4000));

    expect(guard.before(overPage)).toEqual({
      deny: "already read: lines 1-2000 of src/huge.ts are already in this session; reuse that text or start at line 2001",
    });

    expect(guard.before(call({ path: "src/huge.ts", start_line: 1, end_line: 2500 }))).toEqual({
      deny: "already read: lines 1-2000 of src/huge.ts are already in this session; reuse that text or start at line 2001",
    });

    const byteCapped = call({ path: "src/wide.ts", start_line: 1, end_line: 500 });

    expect(guard.before(byteCapped)).toEqual({ allow: true });
    guard.after(byteCapped, readResult("src/wide.ts", 1, 150, 500));

    expect(guard.before(byteCapped)).toEqual({
      deny: "already read: lines 1-150 of src/wide.ts are already in this session; reuse that text or start at line 151",
    });
  });

  test("clamps end_line past total_lines and blocks repeated past-EOF tail reads", () => {
    const guard = new ReadGuard();
    const first = call({ path: "src/short.ts" });

    expect(guard.before(first)).toEqual({ allow: true });
    guard.after(first, readResult("src/short.ts", 1, 20, 20));

    expect(guard.before(call({ path: "src/short.ts", start_line: 1, end_line: 999 }))).toEqual({
      deny: "already read: lines 1-20 of src/short.ts are already in this session; reuse that text",
    });

    expect(guard.before(call({ path: "src/short.ts", start_line: 100, end_line: 110 }))).toEqual({
      deny: "already read: lines 1-20 of src/short.ts are already in this session; reuse that text",
    });
  });

  test("guards empty files across active context and compactions", () => {
    const guard = new ReadGuard();
    const empty = call({ path: "src/empty.ts" });

    expect(guard.before(empty)).toEqual({ allow: true });
    guard.after(empty, readResult("src/empty.ts", 1, 0, 0));

    expect(guard.before(empty)).toEqual({
      deny: "already read: src/empty.ts is empty and already in this session",
    });

    guard.onCompaction();
    expect(guard.before(empty)).toEqual({ allow: true });
    guard.after(empty, readResult("src/empty.ts", 1, 0, 0));
    expect(guard.before(empty)).toHaveProperty("deny");

    guard.onCompaction();

    expect(guard.before(empty)).toEqual({
      deny: "already read: src/empty.ts is empty and was already read multiple times in this session; move on",
    });
  });

  test("resets active coverage on compaction and caps repeated reads across compactions at MAX_SESSION_READS", () => {
    const guard = new ReadGuard();
    const req = call({ path: "src/a.ts", start_line: 1, end_line: 40 });

    expect(guard.before(req)).toEqual({ allow: true });
    guard.after(req, readResult("src/a.ts", 1, 40, 40));
    expect(guard.before(req)).toHaveProperty("deny");

    guard.onCompaction();
    expect(guard.before(req)).toEqual({ allow: true });
    guard.after(req, readResult("src/a.ts", 1, 40, 40));
    expect(guard.before(req)).toHaveProperty("deny");

    guard.onCompaction();

    expect(guard.before(req)).toEqual({
      deny: "already read: lines 1-40 of src/a.ts were already read multiple times in this session; move on",
    });
  });

  test("ignores non-read_file calls on read paths, malformed inputs on read files, and failed reads with page-shaped output", () => {
    const guard = new ReadGuard();
    const covered = call({ path: "src/a.ts", start_line: 1, end_line: 50 });

    expect(guard.before(covered)).toEqual({ allow: true });
    guard.after(covered, readResult("src/a.ts", 1, 50, 50));
    expect(guard.before(call({ path: "src/a.ts", start_line: 5, end_line: 10 }))).toHaveProperty("deny");

    expect(guard.before(call({ pattern: "foo", path: "src/a.ts" }, "grep"))).toEqual({ allow: true });
    expect(guard.before(call({ path: "" }))).toEqual({ allow: true });
    expect(guard.before(call({ path: "src/a.ts", start_line: 10, end_line: 5 }))).toEqual({ allow: true });

    const failed = call({ path: "src/missing.ts", start_line: 1, end_line: 10 });

    expect(guard.before(failed)).toEqual({ allow: true });
    guard.after(failed, readResult("src/missing.ts", 1, 10, 10, true));
    expect(guard.before(failed)).toEqual({ allow: true });
  });
});
