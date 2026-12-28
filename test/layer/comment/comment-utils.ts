import type { JudgedExtraFinding, ValidExtraFields } from "../../../src/harnesses/review/types/extra-review.ts";
import type { CandidateFinding, JudgedFinding, JudgeErrorFields } from "../../../src/harnesses/review/types/review.ts";
import { CommentableLines } from "../../../src/layer/comment/CommentableLines.ts";
import { findingCommentMarker } from "../../../src/layer/comment/comment-utils.ts";
import type {
  CommentPlanInput,
  ExtraReviewReport,
  JudgedExtraReviews,
  KnownFinding,
  PlannedFinding,
  RankedFinding,
  ReviewedCommits,
  WrittenComment,
} from "../../../src/layer/comment/types/comment.ts";

export const HEAD = "a".repeat(40);

export const OTHER_HEAD = "b".repeat(40);

export const BASE = "c".repeat(40);

export const OTHER_PRINT = "e".repeat(64);

export const WHOLE_CHANGE: ReviewedCommits = { fromSha: BASE, incremental: false };

export const NOTE =
  "<sub>👎 If you do not want this finding again, react with 👎; you can reply with the reason.</sub>";

export const PATCH = [
  "diff --git a/src/a.ts b/src/a.ts",
  "index 1111111..2222222 100644",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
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
  "diff --git a/src/old name.ts b/src/new name.ts",
  "similarity index 80%",
  "rename from src/old name.ts",
  "rename to src/new name.ts",
  "index 3333333..4444444 100644",
  "--- a/src/old name.ts\t",
  "+++ b/src/new name.ts\t",
  "@@ -1,3 +1,4 @@",
  " keep 1",
  "+new 2",
  " keep 2",
  " keep 3",
  "diff --git a/src/added.ts b/src/added.ts",
  "new file mode 100644",
  "index 0000000..5555555",
  "--- /dev/null",
  "+++ b/src/added.ts",
  "@@ -0,0 +1,2 @@",
  "+first",
  "+second",
  "\\ No newline at end of file",
  "diff --git a/src/gone.ts b/src/gone.ts",
  "deleted file mode 100644",
  "index 6666666..0000000",
  "--- a/src/gone.ts",
  "+++ /dev/null",
  "@@ -1,2 +0,0 @@",
  "-bye",
  "-now",
  'diff --git "a/src/na\\303\\257ve \\"q\\".ts" "b/src/na\\303\\257ve \\"q\\".ts"',
  "index 7777777..8888888 100644",
  '--- "a/src/na\\303\\257ve \\"q\\".ts"',
  '+++ "b/src/na\\303\\257ve \\"q\\".ts"',
  "@@ -1 +1,2 @@",
  " one",
  "+two",
  "diff --git a/moved.ts b/moved-here.ts",
  "similarity index 100%",
  "rename from moved.ts",
  "rename to moved-here.ts",
  "",
].join("\n");

const reviewed: CandidateFinding = {
  fingerprint: "c".repeat(64),
  file: "src/a.ts",
  start_line: 6,
  end_line: 6,
  category: "bug",
  title: "Division by zero is not handled",
  body: "`div(a, b)` returns Infinity when b is 0.",
  fix: "Check b before dividing.",
  evidence: [{ location: "src/a.ts:6" }],
};

export function finding(fields: Partial<Exclude<JudgedFinding, JudgeErrorFields>> = {}): JudgedFinding {
  return {
    ...reviewed,
    verdict: "verified",
    impact: "broken",
    trigger: "normal",
    fix_effort: "easy",
    origin: "introduced",
    priority: "P1",
    rationale: "b is never checked",
    score: 70,
    action: "inline",
    ...fields,
  };
}

export function known(fields: Partial<CandidateFinding> = {}, ref = "github:review_comment/77"): KnownFinding {
  return { ...reviewed, ...fields, action: "suppressed_known", comment_ref: ref };
}

export function extraFinding(fields: Partial<ValidExtraFields & CandidateFinding> = {}): JudgedExtraFinding {
  return {
    ...reviewed,
    extra_review: "performance",
    verdict: "valid",
    rationale: "it holds",
    action: "inline",
    ...fields,
  };
}

export function extraReviewsOf(
  findings: readonly JudgedExtraFinding[],
  sameDefects: JudgedExtraReviews["sameDefects"] = [],
  report: Partial<ExtraReviewReport> = {},
): JudgedExtraReviews {
  return {
    reviews: [{ report: { name: "performance", status: "completed", ...report }, findings, known: [] }],
    sameDefects,
  };
}

export function unjudged(fields: Partial<CandidateFinding> = {}): JudgedFinding {
  return { ...reviewed, ...fields, judge_error: "model_error: overloaded", action: "stored" };
}

export function planInput(
  findings: readonly JudgedFinding[],
  fields: Partial<CommentPlanInput> = {},
): CommentPlanInput {
  return {
    findings,
    lines: new CommentableLines(PATCH),
    written: [],
    known: [],
    headSha: HEAD,
    reviewed: WHOLE_CHANGE,
    maxInlineComments: 10,
    maxSummaryComments: 10,
    ...fields,
  };
}

export function writtenLine(
  file: string,
  startLine: number,
  endLine: number,
  headSha = HEAD,
  fingerprint = OTHER_PRINT,
): WrittenComment {
  return {
    kind: "line",
    mark: findingCommentMarker(headSha, file, startLine, endLine, fingerprint).mark,
    ref: "github:review_comment/1",
    author: "the-user",
  };
}

export function actions(findings: readonly PlannedFinding[]): string[] {
  return findings.map((planned) => `${planned.title}: ${planned.action}`);
}

export function findingMarker(planned: RankedFinding, headSha = HEAD): string {
  return findingCommentMarker(headSha, planned.file, planned.start_line, planned.end_line, planned.fingerprint).line();
}

export function rendered(text: string): string {
  return Bun.markdown.html(text);
}

export function renderProblems(comment: string, note: string, marker: string): string[] {
  const html = rendered(comment);
  const tail = `<p>${note}</p>\n${marker}\n`;
  const before = html.endsWith(tail) ? html.slice(0, -tail.length) : html;
  const problems: string[] = [];

  if (!html.endsWith(tail)) problems.push(`the note and the marker do not end the comment: ${html.slice(-300)}`);
  if (comment.split("\n").at(-1) !== marker) problems.push("the marker is not the last line");
  if (before.includes("<!--")) problems.push("an HTML comment is in the text");

  if (/<\/?(?:details|summary|div|script|style|textarea|table><tr|s>|x-raw)/.test(before)) {
    problems.push(`raw HTML is in the text: ${before}`);
  }

  return problems;
}
