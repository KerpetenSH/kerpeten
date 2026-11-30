import { describe, expect, test } from "bun:test";
import { CandidateFilter } from "../../../src/harnesses/review/CandidateFilter.ts";
import { checkCandidate, normalizeFindingPath } from "../../../src/harnesses/review/review-utils.ts";
import type { ReviewerFinding } from "../../../src/harnesses/review/types/review.ts";
import { LineSplitter } from "../../../src/text/LineSplitter.ts";

const finding = (start: number, end: number): ReviewerFinding => ({
  file: "src/a.ts",
  start_line: start,
  end_line: end,
  category: "bug",
  title: "t",
  body: "b",
  fix: "f",
  evidence: [{ location: "src/a.ts:1" }],
});

describe("finding paths", () => {
  test("normalizes to the BRIDGE form", () => {
    expect(normalizeFindingPath("./src/a.ts")).toBe("src/a.ts");
    expect(normalizeFindingPath("././src//a.ts")).toBe("src/a.ts");
    expect(normalizeFindingPath("src\\win\\a.ts")).toBe("src/win/a.ts");
    expect(normalizeFindingPath("café/naïve.ts")).toBe("café/naïve.ts");
  });

  test("refuses paths that leave the repository or name nothing", () => {
    for (const bad of ["", "./", "/etc/passwd", "../x", "src/../../x", "src/./a.ts", "src/", "a\nb", "a\0b"]) {
      expect({ bad, path: normalizeFindingPath(bad) }).toEqual({ bad, path: undefined });
    }
  });
});

describe("candidate check", () => {
  const lines = LineSplitter.split("﻿one\r\ntwo\n\n   \nfive\n");

  test("splits lines without a phantom last line", () => {
    expect(lines).toEqual(["one", "two", "", "   ", "five"]);
    expect(LineSplitter.split("")).toEqual([]);
    expect(LineSplitter.split("a")).toEqual(["a"]);
  });

  test("keeps a range inside the file", () => {
    expect(checkCandidate(finding(1, 5), lines, CandidateFilter.MAX_FINDING_LINES)).toEqual({
      kind: "keep",
      finding: finding(1, 5),
      clipped: false,
    });
  });

  test("drops a missing or unreadable file, a reversed range, a line past the end and an all-blank range", () => {
    expect(checkCandidate(finding(1, 1), "missing", CandidateFilter.MAX_FINDING_LINES)).toEqual({
      kind: "drop",
      reason: "no_file",
    });

    expect(checkCandidate(finding(1, 1), "unreadable", CandidateFilter.MAX_FINDING_LINES)).toEqual({
      kind: "drop",
      reason: "unreadable_file",
    });

    expect(checkCandidate(finding(3, 2), lines, CandidateFilter.MAX_FINDING_LINES)).toEqual({
      kind: "drop",
      reason: "bad_range",
    });

    expect(checkCandidate(finding(5, 6), lines, CandidateFilter.MAX_FINDING_LINES)).toEqual({
      kind: "drop",
      reason: "line_outside",
    });

    expect(checkCandidate(finding(3, 4), lines, CandidateFilter.MAX_FINDING_LINES)).toEqual({
      kind: "drop",
      reason: "blank_range",
    });

    expect(checkCandidate(finding(1, 1), [], CandidateFilter.MAX_FINDING_LINES)).toEqual({
      kind: "drop",
      reason: "line_outside",
    });
  });

  test("clips a range longer than 50 lines to the first 50", () => {
    const long = Array.from({ length: 120 }, (_, i) => `line ${i + 1}`);

    expect(
      checkCandidate(finding(10, 10 + CandidateFilter.MAX_FINDING_LINES), long, CandidateFilter.MAX_FINDING_LINES),
    ).toEqual({
      kind: "keep",
      finding: finding(10, 10 + CandidateFilter.MAX_FINDING_LINES - 1),
      clipped: true,
    });

    expect(
      checkCandidate(finding(10, 10 + CandidateFilter.MAX_FINDING_LINES - 1), long, CandidateFilter.MAX_FINDING_LINES),
    ).toMatchObject({
      clipped: false,
    });
  });

  test("judges blankness on the clipped range", () => {
    const text = [...Array.from({ length: 50 }, () => ""), "code"];

    expect(checkCandidate(finding(1, 51), text, CandidateFilter.MAX_FINDING_LINES)).toEqual({
      kind: "drop",
      reason: "blank_range",
    });
  });
});
