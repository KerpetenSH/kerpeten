import { afterEach, describe, expect, test } from "bun:test";
import type { ReviewerFinding, ReviewerStage } from "../../../../src/harnesses/review/types/review.ts";
import { FindingFingerprint } from "../../../../src/layer/finding/FindingFingerprint.ts";
import { CandidateStep } from "../../../../src/workflow/review/step/CandidateStep.ts";
import { runStep } from "../../../app/app-utils.ts";
import { commit, sh, tempRepo, write } from "../../../capability/git/git-utils.ts";
import { capturingLogger, component } from "../../../harnesses/harnesses-utils.ts";
import {
  cleanDirs,
  dirs,
  good,
  repoWithBranch,
  reviewComponent,
  reviewerInput,
  reviewerRun,
  scoped,
} from "../review-utils.ts";

afterEach(cleanDirs);

const fingerprint = await component(FindingFingerprint, [FindingFingerprint]);

const DIV = "export const div = (x: number, y: number) => x / y;";

function repoWithHead(text: string): string {
  const repo = tempRepo("kerpeten-fingerprint-");

  dirs.push(repo);
  write(repo, { "src/a.ts": "export const a = 1;\n" });
  commit(repo, "base");
  sh(repo, ["checkout", "-q", "-b", "feature"]);
  write(repo, { "src/a.ts": text });
  commit(repo, "change");

  return repo;
}

async function keptFingerprints(repo: string, findings: readonly ReviewerFinding[]): Promise<string[]> {
  const state = { ...(await scoped(repo)), review: reviewerRun(findings) };
  const added = await runStep(await reviewComponent(CandidateStep), state);

  if (!("candidates" in added)) throw new Error("the candidate step gave no candidates");

  return added.candidates.kept.map((finding) => finding.fingerprint);
}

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
        kept: [{ ...good, file: "src/a.ts", fingerprint: fingerprint.of("src/a.ts", "bug", [DIV]) }],
        parts: [1],
        dropped: { no_file: 1, line_outside: 1 },
        clipped: 0,
      },
      known: [],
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
          { ...wide, file: "src/a.ts", fingerprint: fingerprint.of("src/a.ts", "bug", ["export const a = 1;", DIV]) },
          { ...sameLinesOfOnePart, file: "src/a.ts", fingerprint: fingerprint.of("src/a.ts", "bug", [DIV]) },
          { ...otherCategory, file: "src/a.ts", fingerprint: fingerprint.of("src/a.ts", "security", [DIV]) },
        ],
        parts: [1, 1, 2],
        dropped: { duplicate: 2 },
        clipped: 0,
      },
      known: [],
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

  test("gives the same fingerprint to the same lines moved down in the file", async () => {
    const at = { ...good, start_line: 2, end_line: 3 };
    const moved = { ...good, start_line: 5, end_line: 6 };
    const lines = `${DIV}\nexport const one = 1;\n`;

    const below = `export const a = 1;\n\nexport const b = 2;\n\n${lines}`;

    const [before] = await keptFingerprints(repoWithHead(`export const a = 1;\n${lines}`), [at]);
    const [after] = await keptFingerprints(repoWithHead(below), [moved]);

    expect(after).toBe(before as string);
    expect(before).toBe(fingerprint.of("src/a.ts", "bug", [DIV, "export const one = 1;"]));
  });

  test("gives the same fingerprint to a file with CRLF line ends and to one with LF", async () => {
    const [lf] = await keptFingerprints(repoWithHead(`export const a = 1;\n${DIV}\n`), [good]);
    const [crlf] = await keptFingerprints(repoWithHead(`export const a = 1;\r\n${DIV}\r\n`), [good]);

    expect(lf).toBe(fingerprint.of("src/a.ts", "bug", [DIV]));
    expect(crlf).toBe(lf as string);
  });

  test("reads the lines at the head commit, not in the working tree", async () => {
    const repo = repoWithHead(`export const a = 1;\n${DIV}\n`);
    const state = { ...(await scoped(repo)), review: reviewerRun([good]) };

    write(repo, { "src/a.ts": "export const a = 1;\nexport const other = 2;\n" });

    const added = await runStep(await reviewComponent(CandidateStep), state);

    expect(added).toMatchObject({ candidates: { kept: [{ fingerprint: fingerprint.of("src/a.ts", "bug", [DIV]) }] } });
  });
});

describe("candidate flow step: findings known from a thumbs-down", () => {
  const thumbed = (print: string | undefined, ref: string) => ({
    ref,
    file: "src/a.ts",
    ...(print === undefined ? {} : { fingerprint: print }),
    title: "Division by zero",
    reactions: [{ user: "bob", createdAt: "2026-11-21T09:00:00Z" }],
  });

  test("takes a finding whose fingerprint has a thumbs-down out of the candidates, with the ref of that comment", async () => {
    const { repo } = repoWithBranch();
    const captured = capturingLogger();
    const print = fingerprint.of("src/a.ts", "bug", [DIV]);
    const other = { ...good, category: "security" as const, title: "Other" };

    const state = {
      ...(await scoped(repo)),
      log: captured.log,
      review: split([[good], [other]]),
      thumbsDowns: {
        thumbed: [
          thumbed(undefined, "github:review_comment/7"),
          thumbed("0".repeat(64), "github:review_comment/6"),
          thumbed(print, "github:review_comment/8"),
        ],
        unread: 0,
      },
    };

    const added = await runStep(await reviewComponent(CandidateStep), state);

    expect(added).toEqual({
      candidates: {
        kept: [{ ...other, file: "src/a.ts", fingerprint: fingerprint.of("src/a.ts", "security", [DIV]) }],
        parts: [2],
        dropped: {},
        clipped: 0,
      },
      known: [
        {
          ...good,
          file: "src/a.ts",
          fingerprint: print,
          action: "suppressed_known",
          comment_ref: "github:review_comment/8",
        },
      ],
    });

    expect(captured.lines.find((line) => line.message === "findings known from a thumbs-down")?.fields).toEqual({
      known: 1,
    });
  });
});
