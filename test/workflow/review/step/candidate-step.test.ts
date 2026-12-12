import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ReviewerFinding, ReviewerStage } from "../../../../src/harnesses/review/types/review.ts";
import { CandidateStep } from "../../../../src/workflow/review/step/CandidateStep.ts";
import { runStep } from "../../../app/app-utils.ts";
import { capturingLogger } from "../../../harnesses/harnesses-utils.ts";
import {
  cleanDirs,
  good,
  repoWithBranch,
  reviewComponent,
  reviewerInput,
  reviewerRun,
  scoped,
} from "../review-utils.ts";

afterEach(cleanDirs);

function split(parts: readonly (readonly ReviewerFinding[])[]): ReviewerStage {
  const one = reviewerRun([]);
  const template = one.parts[0];

  if (template === undefined) throw new Error("the reviewer run has no part");

  return {
    ...one,
    findings: parts.flat(),
    parts: parts.map((findings, index) => ({ ...template, number: index + 1, findings })),
    inputs: parts.map(() => reviewerInput),
  };
}

describe("candidate flow step", () => {
  test("adds the findings that point at real lines at HEAD and counts the dropped ones", async () => {
    const { repo } = repoWithBranch();
    const findings = [good, { ...good, file: "src/missing.ts" }, { ...good, start_line: 500, end_line: 501 }];
    const state = { ...(await scoped(repo)), review: reviewerRun(findings) };

    const added = await runStep(await reviewComponent(CandidateStep), state);

    expect(added).toEqual({
      candidates: {
        kept: [{ ...good, file: "src/a.ts" }],
        parts: [1],
        dropped: { no_file: 1, line_outside: 1 },
        clipped: 0,
      },
    });
  });

  test("drops a finding of a later part on the same file, overlapping lines and the same category, and logs it whole", async () => {
    const { repo } = repoWithBranch();
    const captured = capturingLogger();
    const wide = { ...good, start_line: 1, end_line: 2 };
    const again = { ...good, file: "src/a.ts", title: "Zero divisor", body: "y may be zero", fix: "Check y." };
    const otherCategory = { ...good, category: "security" as const, title: "Other" };
    const sameLinesOfOnePart = { ...good, title: "Second defect on the line" };

    const state = {
      ...(await scoped(repo)),
      log: captured.log,
      review: split([[wide, sameLinesOfOnePart], [again, otherCategory], [{ ...good, start_line: 1, end_line: 1 }]]),
    };

    const added = await runStep(await reviewComponent(CandidateStep), state);

    expect(added).toEqual({
      candidates: {
        kept: [
          { ...wide, file: "src/a.ts" },
          { ...sameLinesOfOnePart, file: "src/a.ts" },
          { ...otherCategory, file: "src/a.ts" },
        ],
        parts: [1, 1, 2],
        dropped: { duplicate: 2 },
        clipped: 0,
      },
    });

    expect(
      captured.lines.filter((line) => line.message === "duplicate finding removed").map((line) => line.fields),
    ).toEqual([
      {
        part: 2,
        kept_part: 1,
        file: "src/a.ts",
        start_line: 2,
        end_line: 2,
        category: "bug",
        title: "Zero divisor",
        body: "y may be zero",
        fix: "Check y.",
        evidence: "src/a.ts:2",
      },
      {
        part: 3,
        kept_part: 1,
        file: "src/a.ts",
        start_line: 1,
        end_line: 1,
        category: "bug",
        title: "Division by zero",
        body: "y can be 0",
        fix: "Throw when y is 0.",
        evidence: "src/a.ts:2",
      },
    ]);
  });

  test("with KERPETEN_ASTRA_REPLAY gives the candidates of the file as they are, in their order", async () => {
    const { repo } = repoWithBranch();
    const missing = { ...good, file: "src/missing.ts" };
    const file = join(repo, "replay.json");

    writeFileSync(file, JSON.stringify({ findings: [missing, good], parts: [2, 1] }));

    const state = { ...(await scoped(repo)), review: split([[], []]) };
    const step = await reviewComponent(CandidateStep, () => 0, { KERPETEN_ASTRA_REPLAY: file });

    expect(await runStep(step, state)).toEqual({
      candidates: { kept: [missing, good], parts: [2, 1], dropped: {}, clipped: 0 },
    });
  });

  test("a replay file that names a part the change does not have stops the review", async () => {
    const { repo } = repoWithBranch();
    const file = join(repo, "replay.json");

    writeFileSync(file, JSON.stringify({ findings: [good], parts: [2] }));

    const state = { ...(await scoped(repo)), review: reviewerRun([]) };
    const step = await reviewComponent(CandidateStep, () => 0, { KERPETEN_ASTRA_REPLAY: file });

    expect(runStep(step, state)).rejects.toThrow("part 2, but the change has 1 parts");
  });
});
