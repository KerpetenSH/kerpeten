import { describe, expect, test } from "bun:test";
import { ReviewerFindingsBook } from "../../../src/harnesses/review/ReviewerFindingsBook.ts";
import type { ReviewerFinding } from "../../../src/harnesses/review/types/review.ts";

const finding: ReviewerFinding = {
  file: "src/a.ts",
  start_line: 2,
  end_line: 3,
  category: "bug",
  title: "Division by zero",
  body: "y can be 0",
  fix: "Throw when y is 0.",
  evidence: [{ location: "src/a.ts:2" }],
};

const second: ReviewerFinding = { ...finding, file: "src/b.ts", start_line: 7, end_line: 7, title: "Unchecked index" };

const third: ReviewerFinding = { ...finding, start_line: 9, end_line: 12, title: "Lost error" };

describe("reviewer findings book", () => {
  test("offers save_finding, list_findings and remove_finding", () => {
    const book = new ReviewerFindingsBook();

    expect(book.tools.map((tool) => tool.name)).toEqual(["save_finding", "list_findings", "remove_finding"]);
    expect(book.has("save_finding")).toBe(true);
    expect(book.has("read_file")).toBe(false);
  });

  test("an empty book answers with no findings, and its list says that none is saved", () => {
    const book = new ReviewerFindingsBook();

    expect(book.answer()).toEqual({ findings: [] });
    expect(book.call("list_findings", {})).toEqual({ ok: true, output: "no findings saved" });
  });

  test("each saved finding gets the next number, and the answer keeps the order they were saved in", () => {
    const book = new ReviewerFindingsBook();

    expect(book.call("save_finding", finding)).toEqual({ ok: true, output: "saved as finding 1; 1 saved" });
    expect(book.call("save_finding", second)).toEqual({ ok: true, output: "saved as finding 2; 2 saved" });
    expect(book.call("save_finding", third)).toEqual({ ok: true, output: "saved as finding 3; 3 saved" });
    expect(book.answer()).toEqual({ findings: [finding, second, third] });
  });

  test("the list shows the number, path, lines and title of every saved finding", () => {
    const book = new ReviewerFindingsBook();

    book.call("save_finding", finding);
    book.call("save_finding", second);

    expect(book.call("list_findings", {})).toEqual({
      ok: true,
      output: "1. src/a.ts:2-3 Division by zero\n2. src/b.ts:7-7 Unchecked index",
    });
  });

  test("a removed finding leaves the answer, and the others keep their numbers", () => {
    const book = new ReviewerFindingsBook();

    book.call("save_finding", finding);
    book.call("save_finding", second);

    expect(book.call("remove_finding", { number: 1 })).toEqual({ ok: true, output: "finding 1 removed; 1 saved" });
    expect(book.call("save_finding", third)).toEqual({ ok: true, output: "saved as finding 3; 2 saved" });

    expect(book.call("list_findings", {})).toEqual({
      ok: true,
      output: "2. src/b.ts:7-7 Unchecked index\n3. src/a.ts:9-12 Lost error",
    });

    expect(book.call("remove_finding", { number: 3 })).toEqual({ ok: true, output: "finding 3 removed; 1 saved" });
    expect(book.answer()).toEqual({ findings: [second] });
  });

  test("removing a number that is not saved is a tool error and changes nothing", () => {
    const book = new ReviewerFindingsBook();

    book.call("save_finding", finding);
    book.call("remove_finding", { number: 1 });

    expect(book.call("remove_finding", { number: 1 })).toEqual({
      ok: false,
      error: "no saved finding has the number 1",
    });

    expect(book.call("remove_finding", { number: 7 })).toEqual({
      ok: false,
      error: "no saved finding has the number 7",
    });

    expect(book.answer()).toEqual({ findings: [] });
  });

  test("a finding outside the reviewer finding schema is refused and not saved", () => {
    const book = new ReviewerFindingsBook();
    const { fix: _fix, ...withoutFix } = finding;

    for (const bad of [{ ...finding, category: "style" }, withoutFix, { ...finding, extra: 1 }, "src/a.ts"]) {
      expect(book.call("save_finding", bad)).toMatchObject({ ok: false, error: expect.any(String) });
    }

    expect(book.call("remove_finding", { number: 0 })).toMatchObject({ ok: false });
    expect(book.call("list_findings", { all: true })).toMatchObject({ ok: false });
    expect(book.answer()).toEqual({ findings: [] });
    expect(book.call("save_finding", finding)).toEqual({ ok: true, output: "saved as finding 1; 1 saved" });
  });
});
