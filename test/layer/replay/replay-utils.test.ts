import { describe, expect, test } from "bun:test";
import type { Finding } from "../../../src/api/types/api.generated.ts";
import { replayedFindings } from "../../../src/layer/replay/replay-utils.ts";

const base: Finding = {
  fingerprint: "a".repeat(64),
  file: "src/a.ts",
  start_line: 1,
  end_line: 2,
  category: "bug",
  title: "Title",
  body: "Body",
  evidence: [{ location: "src/a.ts:1" }],
  action: "inline",
};

const labels = {
  verdict: "verified",
  impact: "broken",
  trigger: "normal",
  fix_effort: "easy",
  origin: "introduced",
  rationale: "why",
  priority: "P1",
  score: 70,
} as const;

function actions(findings: readonly Finding[]) {
  const { findings: normal, known, extras } = replayedFindings({ findings: [...findings] });
  const extra = extras?.reviews.flatMap((review) => review.findings) ?? [];

  return { normal: normal.map((f) => f.action), known: known.length, extra: extra.map((f) => f.action) };
}

describe("the findings of a run for a replay", () => {
  test("keep their place, and one that was already written goes on its lines", () => {
    expect(
      actions([
        { ...base, ...labels, comment_ref: "github:review_comment/1" },
        { ...base, ...labels, action: "summary", comment_ref: "github:issue_comment/1" },
        { ...base, ...labels, action: "stored" },
        { ...base, ...labels, action: "suppressed_duplicate" },
        { ...base, action: "stored", judge_error: "no answer" },
        { ...base, action: "suppressed_known" },
      ]),
    ).toEqual({ normal: ["inline", "summary", "stored", "inline", "stored"], known: 1, extra: [] });
  });

  test("of an extra review stay with their review", () => {
    const extra = { ...base, extra_review: "performance", rationale: "why" };

    const findings: Finding[] = [
      { ...extra, verdict: "valid", comment_ref: "github:review_comment/1" },
      { ...extra, verdict: "valid", action: "stored" },
      { ...extra, verdict: "not_valid", action: "stored" },
      { ...extra, action: "suppressed_known" },
    ];

    expect(actions(findings)).toEqual({ normal: [], known: 0, extra: ["inline", "stored", "stored"] });

    expect(replayedFindings({ findings }).extras?.reviews.map(({ report, known }) => [report, known.length])).toEqual([
      [{ name: "performance", status: "completed" }, 1],
    ]);
  });

  test("lose the comment of the old merge request", () => {
    const { findings } = replayedFindings({
      findings: [{ ...base, ...labels, comment_ref: "github:review_comment/1" }],
    });

    expect(findings[0]).not.toHaveProperty("comment_ref");
    expect(findings[0]).toMatchObject({ fix: "", score: 70 });
  });

  test("without the labels of the judge are an error, never a comment with holes", () => {
    expect(() => replayedFindings({ findings: [{ ...base, action: "suppressed_duplicate" }] })).toThrow(
      "the finding on src/a.ts:1 of the run has no labels of a judge",
    );
  });
});
