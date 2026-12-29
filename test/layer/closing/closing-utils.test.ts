import { describe, expect, test } from "bun:test";
import { closingThreads, findingOutcome, linesChanged } from "../../../src/layer/closing/closing-utils.ts";
import type { EndedFinding } from "../../../src/layer/closing/types/closing.ts";

const NONE = { resolved: false, thumbs_down: false, lines_changed: false };

describe("whether the lines of a finding changed", () => {
  const written = { text: "a\nif (x) {\n  y();\n}\nb\n", start: 2, end: 4 };

  test("lines that moved, or changed only in their spaces or line ends, are still there", () => {
    expect(linesChanged(written, "new\nnew\na\nif (x) {\n  y();\n}\nb\n")).toBe(false);
    expect(linesChanged(written, "a\nif(x){\n  y( );\n}\nb\n")).toBe(false);
    expect(linesChanged(written, "a\r\n\tif (x)  {\r\n\t\ty();\r\n\t}\r\n")).toBe(false);
  });

  test("a line that changed, went away or got another one in between is a change", () => {
    expect(linesChanged(written, "a\nif (x) {\n  z();\n}\nb\n")).toBe(true);
    expect(linesChanged(written, "a\nif (x) {\n}\nb\n")).toBe(true);
    expect(linesChanged(written, "a\nif (x) {\n  log();\n  y();\n}\nb\n")).toBe(true);
    expect(linesChanged(written, "")).toBe(true);
  });

  test("lines the old text does not have say nothing", () => {
    expect(linesChanged({ text: "a\n", start: 5, end: 6 }, "b\n")).toBe(false);
  });
});

describe("what became of a finding", () => {
  test("changed code settles it, then a 👎 counts, also on a resolved thread, then the resolved mark", () => {
    expect(findingOutcome({ resolved: true, thumbs_down: true, lines_changed: true })).toBe("fixed");
    expect(findingOutcome({ resolved: true, thumbs_down: true, lines_changed: false })).toBe("known");
    expect(findingOutcome({ ...NONE, resolved: true })).toBe("fixed");
    expect(findingOutcome(NONE)).toBe("unanswered");
  });

  test("comments with the same fingerprint are one thread, and only a turned down finding is known", () => {
    const known = { title: "t", file: "a.ts", marked_by: "ada", marked_at: "2026-12-01T12:00:00.000Z" };
    const plain: EndedFinding = { fingerprint: "a", comment_ref: "1", signals: NONE };

    const findings: EndedFinding[] = [
      plain,
      { ...plain, comment_ref: "2", signals: { ...NONE, thumbs_down: true }, known },
      { fingerprint: "b", comment_ref: "3", signals: { ...NONE, thumbs_down: true, lines_changed: true }, known },
      { fingerprint: "c", comment_ref: "4", signals: NONE },
    ];

    expect(closingThreads(findings)).toEqual({
      threads: [
        { fingerprint: "a", comment_ref: "2", outcome: "known", signals: { ...NONE, thumbs_down: true } },
        {
          fingerprint: "b",
          comment_ref: "3",
          outcome: "fixed",
          signals: { ...NONE, thumbs_down: true, lines_changed: true },
        },
        { fingerprint: "c", comment_ref: "4", outcome: "unanswered", signals: NONE },
      ],
      known: [{ fingerprint: "a", ...known }],
    });
  });
});
