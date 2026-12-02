import { describe, expect, test } from "bun:test";
import { JudgeVerdictBook } from "../../../src/harnesses/judge/JudgeVerdictBook.ts";
import type { JudgeOutput } from "../../../src/harnesses/judge/types/judge.ts";

const labels: JudgeOutput = {
  impact: "broken",
  trigger: "normal",
  fix_effort: "easy",
  verdict: "verified",
  origin: "introduced",
  rationale: "y is never checked.",
  evidence: [{ location: "src/a.ts:2", note: "the division" }],
};

describe("judge verdict book", () => {
  test("offers submit_verdict and has no answer before a submission", () => {
    const book = new JudgeVerdictBook();

    expect(book.tools.map((tool) => tool.name)).toEqual(["submit_verdict"]);
    expect(book.has("submit_verdict")).toBe(true);
    expect(book.answer()).toBeUndefined();
    expect(book.complete()).toBe(false);
  });

  test("a submission is the answer and completes the book, and a later one replaces it", () => {
    const book = new JudgeVerdictBook();
    const refuted: JudgeOutput = { ...labels, verdict: "refuted", rationale: "y is checked by the caller." };

    expect(book.call("submit_verdict", labels)).toEqual({ ok: true, output: "labels submitted" });
    expect(book.answer()).toEqual(labels);
    expect(book.complete()).toBe(true);
    expect(book.call("submit_verdict", refuted)).toEqual({ ok: true, output: "labels replaced" });
    expect(book.answer()).toEqual(refuted);
  });

  test("labels outside the judge output schema are refused and keep the answer as it was", () => {
    const book = new JudgeVerdictBook();
    const { rationale: _rationale, ...withoutRationale } = labels;

    for (const bad of [
      { ...labels, impact: "cosmetic", fix_effort: "n/a" },
      { ...labels, trigger: "n/a" },
      { ...labels, verdict: "maybe" },
      withoutRationale,
    ]) {
      expect(book.call("submit_verdict", bad)).toMatchObject({ ok: false, error: expect.any(String) });
    }

    expect(book.answer()).toBeUndefined();
    expect(book.complete()).toBe(false);

    book.call("submit_verdict", labels);

    expect(book.call("submit_verdict", { ...labels, impact: "cosmetic", fix_effort: "n/a" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("impact cosmetic takes trigger n/a"),
    });

    expect(book.answer()).toEqual(labels);
  });
});
