import { describe, expect, test } from "bun:test";
import { CommentMarker } from "../../../src/layer/comment/CommentMarker.ts";
import { CommentPlanner } from "../../../src/layer/comment/CommentPlanner.ts";
import { findingCommentMarker, summaryCommentMarker } from "../../../src/layer/comment/comment-utils.ts";
import type { WrittenComment } from "../../../src/layer/comment/types/comment.ts";
import { component } from "../../harnesses/harnesses-utils.ts";
import {
  actions,
  BASE,
  extraFinding,
  extraReviewsOf,
  finding,
  findingMarker,
  HEAD,
  known,
  NOTE,
  OTHER_HEAD,
  OTHER_PRINT,
  planInput,
  unjudged,
  WHOLE_CHANGE,
  writtenLine,
} from "./comment-utils.ts";

const planner = await component(CommentPlanner, [CommentPlanner]);

const SUMMARY_MARKER = `<!-- kerpeten:summary v1 head=${HEAD} -->`;

const HELD_MARKER = `<!-- kerpeten:summary v1 head=${BASE} -->`;

const REF = "github:review_comment/501";

const SUMMARY_REF = "github:issue_comment/900";

const NOTHING = [
  "## Kerpeten review",
  `Reviewed commit ${HEAD}. Line comments in this run: 0.`,
  "The review found nothing to report.",
  SUMMARY_MARKER,
].join("\n\n");

describe("comment planner: stored findings", () => {
  test("a refuted finding, one the judge did not label and one under the threshold stay stored and are never written", () => {
    const refuted = finding({ title: "Refuted", verdict: "refuted", score: 0, action: "stored" });
    const low = finding({ title: "Low", score: 15, action: "stored" });
    const failed = unjudged({ title: "Unjudged" });
    const plan = planner.plan(planInput([refuted, low, failed]));

    expect(actions(plan.findings)).toEqual(["Refuted: stored", "Low: stored", "Unjudged: stored"]);
    expect(plan.findings).toEqual([refuted, low, failed]);
    expect(plan.lineComments).toEqual([]);
    expect(plan.counts).toEqual({ inline: 0, summary: 0, duplicate: 0, known: 0, stored: 3 });

    expect(plan.summary).toEqual({
      body: [
        "## Kerpeten review",
        `Reviewed commit ${HEAD}. Line comments in this run: 0.`,
        "⚠️ Findings that could not be checked, so they are not written here: 1. The output of the review run lists them.",
        HELD_MARKER,
      ].join("\n\n"),
      omitted: 0,
    });

    expect(planner.plan(planInput([refuted, low])).summary).toEqual({ body: NOTHING, omitted: 0 });
  });

  test("the count of the findings the judge could not judge stays in the summary that is written again after the line comments", () => {
    const plan = planner.plan(planInput([finding(), unjudged({ title: "Unjudged" }), unjudged({ title: "Other" })]));
    const counted = "⚠️ Findings that could not be checked, so they are not written here: 2.";

    expect(plan.summary.body).toContain(`Line comments in this run: 1.\n\n${counted}`);

    const after = planner.afterLineComments({
      plan,
      results: [{ kind: "failed" }],
      headSha: HEAD,
      reviewed: WHOLE_CHANGE,
    });

    expect(after.summary.body).toContain(
      `Line comments in this run: 0.\n\n⚠️ Findings whose comment may be missing here, because writing it failed: 1. The output of the review run lists them.\n\n${counted}`,
    );

    expect(after.summary.body).not.toContain("nothing to report");
  });

  test("a stored finding stays stored when a line comment for its lines is already written", () => {
    const low = finding({ title: "Low", score: 15, action: "stored" });
    const plan = planner.plan(planInput([low, unjudged()], { written: [writtenLine("src/a.ts", 6, 6)] }));

    expect(plan.findings.map((planned) => planned.action)).toEqual(["stored", "stored"]);
    expect(plan.counts).toEqual({ inline: 0, summary: 0, duplicate: 0, known: 0, stored: 2 });
  });

  test("a run without a finding still has a summary, which says that nothing was found", () => {
    const plan = planner.plan(planInput([]));

    expect(plan).toEqual({
      findings: [],
      lineComments: [],
      summary: { body: NOTHING, omitted: 0 },
      counts: { inline: 0, summary: 0, duplicate: 0, known: 0, stored: 0 },
    });
  });
});

describe("comment planner: findings that are already written", () => {
  test("a line comment of Kerpeten with the same commit, file and lines makes the finding a duplicate that is not written", () => {
    const first = finding({ title: "Written" });
    const second = finding({ title: "New", start_line: 22, end_line: 23 });
    const plan = planner.plan(planInput([first, second], { written: [writtenLine("src/a.ts", 6, 6)] }));

    expect(actions(plan.findings)).toEqual(["Written: suppressed_duplicate", "New: inline"]);
    expect(plan.lineComments.map((comment) => comment.startLine)).toEqual([22]);
    expect(plan.summary.body).not.toContain("Written");
    expect(plan.summary.body).toContain("Line comments in this run: 1. Findings that already had a line comment: 1.");
    expect(plan.counts).toEqual({ inline: 1, summary: 0, duplicate: 1, known: 0, stored: 0 });
  });

  test("a finding the scorer gave the summary is a duplicate too when its line comment is there", () => {
    const plan = planner.plan(
      planInput([finding({ score: 40, action: "summary" })], { written: [writtenLine("src/a.ts", 6, 6)] }),
    );

    expect(plan.findings.map((planned) => planned.action)).toEqual(["suppressed_duplicate"]);
    expect(plan.summary.body).not.toContain("###");
  });

  test("another commit, another file, another first or last line make no duplicate", () => {
    const others = [
      writtenLine("src/a.ts", 6, 6, OTHER_HEAD),
      writtenLine("src/b.ts", 6, 6),
      writtenLine("src/a.ts", 5, 6),
      writtenLine("src/a.ts", 6, 7),
    ];

    const plan = planner.plan(planInput([finding()], { written: others }));

    expect(plan.findings.map((planned) => planned.action)).toEqual(["inline"]);
  });

  test("a marker in a comment that sits on no line, and a summary marker, make no duplicate", () => {
    const finding66 = findingCommentMarker(HEAD, "src/a.ts", 6, 6, finding().fingerprint).mark;
    const general: WrittenComment = { kind: "general", mark: finding66, ref: "github:issue_comment/1", author: "ada" };

    const summaryOnLine: WrittenComment = {
      kind: "line",
      mark: summaryCommentMarker(HEAD).mark,
      ref: REF,
      author: "ada",
    };

    const summary: WrittenComment = {
      kind: "general",
      mark: summaryCommentMarker(HEAD).mark,
      ref: SUMMARY_REF,
      author: "ada",
    };

    const plan = planner.plan(planInput([finding()], { written: [general, summaryOnLine, summary] }));

    expect(plan.findings.map((planned) => planned.action)).toEqual(["inline"]);
  });

  test("a line comment of Kerpeten with the fingerprint of the finding makes it a duplicate, also from another commit and other lines", () => {
    const moved = writtenLine("src/a.ts", 2, 3, OTHER_HEAD, finding().fingerprint);
    const other = finding({ title: "Other", start_line: 22, end_line: 22, fingerprint: OTHER_PRINT.replace("e", "f") });
    const plan = planner.plan(planInput([finding({ title: "Moved" }), other], { written: [moved] }));

    expect(actions(plan.findings)).toEqual(["Moved: suppressed_duplicate", "Other: inline"]);
    expect(plan.counts).toEqual({ inline: 1, summary: 0, duplicate: 1, known: 0, stored: 0 });
  });

  test("a line comment with a version 1 marker, which has no fingerprint, makes a duplicate only by its commit and place", () => {
    const first = (startLine: number): WrittenComment => ({
      kind: "line",
      mark: new CommentMarker({
        kind: "finding",
        version: 1,
        headSha: HEAD,
        file: "src/a.ts",
        startLine,
        endLine: startLine,
      }).mark,
      ref: REF,
      author: "the-user",
    });

    expect(planner.plan(planInput([finding()], { written: [first(6)] })).findings[0]?.action).toBe(
      "suppressed_duplicate",
    );

    expect(planner.plan(planInput([finding()], { written: [first(4)] })).findings[0]?.action).toBe("inline");
  });

  test("duplicates are taken out before the limit, so they do not count against it", () => {
    const findings = [
      finding({ title: "Written top", score: 95 }),
      finding({ title: "Second", start_line: 4, end_line: 4, score: 80 }),
      finding({ title: "Third", start_line: 22, end_line: 22, score: 70 }),
      finding({ title: "Fourth", start_line: 24, end_line: 24, score: 65 }),
    ];

    const plan = planner.plan(planInput(findings, { maxInlineComments: 2, written: [writtenLine("src/a.ts", 6, 6)] }));

    expect(actions(plan.findings)).toEqual([
      "Written top: suppressed_duplicate",
      "Second: inline",
      "Third: inline",
      "Fourth: summary",
    ]);

    expect(plan.counts).toEqual({ inline: 2, summary: 1, duplicate: 1, known: 0, stored: 0 });
  });
});

describe("comment planner: findings known from a thumbs-down", () => {
  test("a known finding is listed after the others as suppressed_known with the ref of its comment, and nothing is written for it", () => {
    const thumbed = known({ title: "Thumbed", start_line: 22, end_line: 22 }, "github:review_comment/77");
    const plan = planner.plan(planInput([finding({ title: "New" })], { known: [thumbed] }));

    expect(actions(plan.findings)).toEqual(["New: inline", "Thumbed: suppressed_known"]);
    expect(plan.findings[1]).toEqual(thumbed);
    expect(plan.lineComments.map((comment) => comment.startLine)).toEqual([6]);
    expect(plan.summary.body).not.toContain("Thumbed");
    expect(plan.counts).toEqual({ inline: 1, summary: 0, duplicate: 0, known: 1, stored: 0 });

    expect(plan.summary.body).toContain(
      "Line comments in this run: 1. Findings left out because their earlier line comment has a 👎: 1.",
    );
  });

  test("known findings take no place in the limits, and the count stays after the comments are written", () => {
    const plan = planner.plan(
      planInput(
        [
          finding({ title: "New" }),
          finding({ title: "Low", start_line: 22, end_line: 22, score: 40, action: "summary" }),
        ],
        {
          known: [known({ title: "One" }), known({ title: "Two" })],
          maxInlineComments: 1,
          maxSummaryComments: 1,
        },
      ),
    );

    expect(actions(plan.findings)).toEqual([
      "New: inline",
      "Low: summary",
      "One: suppressed_known",
      "Two: suppressed_known",
    ]);

    const after = planner.afterLineComments({
      plan,
      results: [{ kind: "written", ref: REF }],
      headSha: HEAD,
      reviewed: WHOLE_CHANGE,
      maxSummaryComments: 1,
    });

    const done = planner.afterSummary(after, SUMMARY_REF);

    expect(actions(done.findings)).toEqual([
      "New: inline",
      "Low: summary",
      "One: suppressed_known",
      "Two: suppressed_known",
    ]);

    expect(done.counts).toEqual({ inline: 1, summary: 1, duplicate: 0, known: 2, stored: 0 });
    expect(done.summary.body).toContain("Findings left out because their earlier line comment has a 👎: 2.");
    expect(planner.writes(done)).toEqual([true, true, false, false]);
  });

  test("a plan with only known findings says so in the summary and does not say the review found nothing", () => {
    const plan = planner.plan(planInput([], { known: [known()] }));

    expect(plan.summary.body).toContain("Findings left out because their earlier line comment has a 👎: 1.");
    expect(plan.summary.body).not.toContain("nothing to report");
  });
});

describe("comment planner: line comments", () => {
  test("a finding the scorer gave a line comment gets one when its whole range lies in one hunk", () => {
    const inside = finding({ start_line: 3, end_line: 9 });
    const plan = planner.plan(planInput([inside]));

    expect(plan.findings).toEqual([inside]);
    expect(plan.lineComments.length).toBe(1);
    expect(plan.lineComments[0]).toMatchObject({ file: "src/a.ts", startLine: 3, endLine: 9, cut: false });
    expect(plan.lineComments[0]?.body.endsWith(`\n\n${NOTE}\n${findingMarker(inside)}`)).toBe(true);

    expect(plan.summary.body).toBe(
      ["## Kerpeten review", `Reviewed commit ${HEAD}. Line comments in this run: 1.`, SUMMARY_MARKER].join("\n\n"),
    );
  });

  test("a range that touches the edge of a hunk stays on its lines, one line further goes to the summary", () => {
    const findings = [
      finding({ title: "First line of the hunk", start_line: 3, end_line: 3 }),
      finding({ title: "Last line of the hunk", start_line: 9, end_line: 9 }),
      finding({ title: "One line before", start_line: 2, end_line: 3 }),
      finding({ title: "One line after", start_line: 9, end_line: 10 }),
      finding({ title: "Across two hunks", start_line: 8, end_line: 21 }),
      finding({ title: "Between the hunks", start_line: 14, end_line: 14 }),
    ];

    expect(actions(planner.plan(planInput(findings)).findings)).toEqual([
      "First line of the hunk: inline",
      "Last line of the hunk: inline",
      "One line before: summary",
      "One line after: summary",
      "Across two hunks: summary",
      "Between the hunks: summary",
    ]);
  });

  test("a file that is not in the diff, a deleted file and the old path of a renamed file go to the summary", () => {
    const findings = [
      finding({ title: "Not in the diff", file: "src/untouched.ts" }),
      finding({ title: "Deleted", file: "src/gone.ts", start_line: 1, end_line: 1 }),
      finding({ title: "Old path", file: "src/old name.ts", start_line: 2, end_line: 2 }),
      finding({ title: "New path", file: "src/new name.ts", start_line: 2, end_line: 2 }),
      finding({ title: "Added", file: "src/added.ts", start_line: 1, end_line: 2 }),
    ];

    const plan = planner.plan(planInput(findings));

    expect(actions(plan.findings)).toEqual([
      "Not in the diff: summary",
      "Deleted: summary",
      "Old path: summary",
      "New path: inline",
      "Added: inline",
    ]);

    expect(plan.summary.body).toContain("### 🟠 P1 · Not in the diff\n\n`src/untouched.ts:6` · 🐛 Bug");
    expect(plan.summary.body).toContain("### 🟠 P1 · Deleted\n\n`src/gone.ts:1` · 🐛 Bug");
  });

  test("a finding the scorer gave the summary stays in the summary, also inside a hunk", () => {
    const plan = planner.plan(planInput([finding({ score: 40, action: "summary" })]));

    expect(plan.findings.map((planned) => planned.action)).toEqual(["summary"]);
    expect(plan.lineComments).toEqual([]);
    expect(plan.summary.body).toContain("### 🟠 P1 · Division by zero is not handled\n\n`src/a.ts:6` · 🐛 Bug");
    expect(plan.counts).toEqual({ inline: 0, summary: 1, duplicate: 0, known: 0, stored: 0 });
  });

  test("an unverified finding the scorer gave the summary is listed with its open question, also inside a hunk and after the line comments were written", () => {
    const asked = finding({
      title: "Asked",
      verdict: "unverified",
      trigger: "unknown",
      priority: "P2",
      open_question: "Can a caller pass 0 for b?",
      score: 35,
      action: "summary",
    });

    const stored = finding({ title: "Not asked", verdict: "unverified", score: 38, action: "stored" });
    const plan = planner.plan(planInput([finding(), asked, stored]));

    const listed =
      "### 🟡 P2 · Asked\n\n`src/a.ts:6` · 🐛 Bug\n\n`div(a, b)` returns Infinity when b is 0.\n\n❓ **Open question:** Can a caller pass 0 for b?\n\n**🔧 Fix**\n\nCheck b before dividing.";

    expect(actions(plan.findings)).toEqual([
      "Division by zero is not handled: inline",
      "Asked: summary",
      "Not asked: stored",
    ]);

    expect(plan.findings[1]).toEqual(asked);
    expect(plan.lineComments.length).toBe(1);
    expect(plan.lineComments[0]?.body).not.toContain("Open question");
    expect(plan.summary.body).toContain(listed);
    expect(plan.summary.body).not.toContain("Not asked");
    expect(plan.counts).toEqual({ inline: 1, summary: 1, duplicate: 0, known: 0, stored: 1 });

    const after = planner.afterLineComments({
      plan,
      results: [{ kind: "written", ref: REF }],
      headSha: HEAD,
      reviewed: WHOLE_CHANGE,
    });

    expect(after.summary.body).toContain(listed);
    expect(planner.afterSummary(after, SUMMARY_REF).findings[1]).toEqual({ ...asked, comment_ref: SUMMARY_REF });
  });
});

describe("comment planner: the limit of line comments", () => {
  const findings = [
    finding({ title: "Low", start_line: 4, end_line: 4, score: 61 }),
    finding({ title: "High", start_line: 22, end_line: 22, score: 95 }),
    finding({ title: "Middle", start_line: 6, end_line: 6, score: 80 }),
    finding({ title: "Outside a hunk", start_line: 14, end_line: 14, score: 99 }),
    finding({ title: "Scored for the summary", start_line: 5, end_line: 5, score: 30, action: "summary" }),
  ];

  test("with more findings than the limit, the highest scores keep their lines and the others go to the summary", () => {
    const plan = planner.plan(planInput(findings, { maxInlineComments: 2 }));

    expect(actions(plan.findings)).toEqual([
      "Low: summary",
      "High: inline",
      "Middle: inline",
      "Outside a hunk: summary",
      "Scored for the summary: summary",
    ]);

    expect(plan.lineComments.map((comment) => comment.startLine)).toEqual([22, 6]);

    expect(plan.summary.body.match(/^### .*$/gm)).toEqual([
      "### 🟠 P1 · Outside a hunk",
      "### 🟠 P1 · Low",
      "### 🟠 P1 · Scored for the summary",
    ]);

    expect(plan.counts).toEqual({ inline: 2, summary: 3, duplicate: 0, known: 0, stored: 0 });
  });

  test("a finding that cannot sit on its lines takes no place of the limit", () => {
    const plan = planner.plan(planInput(findings, { maxInlineComments: 3 }));

    expect(plan.lineComments.map((comment) => comment.startLine)).toEqual([22, 6, 4]);
  });

  test("with the limit 0 every finding goes to the summary", () => {
    const plan = planner.plan(planInput(findings, { maxInlineComments: 0 }));

    expect(plan.lineComments).toEqual([]);
    expect(plan.findings.every((planned) => planned.action === "summary")).toBe(true);
    expect(plan.summary.body).toContain("Line comments in this run: 0.\n\n---\n\n### 🟠 P1 · Outside a hunk");
  });

  test("equal scores are ordered by the file, then the first line, then the title", () => {
    const equal = [
      finding({ title: "b title", file: "src/a.ts", start_line: 22, end_line: 22 }),
      finding({ title: "a title", file: "src/a.ts", start_line: 22, end_line: 22 }),
      finding({ title: "z title", file: "src/a.ts", start_line: 4, end_line: 4 }),
      finding({ title: "y title", file: "src/added.ts", start_line: 1, end_line: 1 }),
      finding({ title: "x title", file: "src/Zed.ts", start_line: 1, end_line: 1, action: "summary" }),
      finding({ title: "higher", file: "src/new name.ts", start_line: 1, end_line: 1, score: 70.01 }),
    ];

    const plan = planner.plan(planInput(equal, { maxInlineComments: 3 }));

    expect(actions(plan.findings)).toEqual([
      "b title: summary",
      "a title: inline",
      "z title: inline",
      "y title: summary",
      "x title: summary",
      "higher: inline",
    ]);

    expect(plan.lineComments.map((comment) => `${comment.file}:${comment.startLine}`)).toEqual([
      "src/new name.ts:1",
      "src/a.ts:4",
      "src/a.ts:22",
    ]);

    expect(plan.summary.body.match(/^### .*$/gm)).toEqual([
      "### 🟠 P1 · x title",
      "### 🟠 P1 · b title",
      "### 🟠 P1 · y title",
    ]);
  });

  test("a limit that is no count is refused", () => {
    expect(() => planner.plan(planInput([], { maxInlineComments: -1 }))).toThrow("not a count of line comments: -1");
    expect(() => planner.plan(planInput([], { maxInlineComments: 1.5 }))).toThrow("not a count of line comments: 1.5");

    expect(() => planner.plan(planInput([], { maxSummaryComments: -1 }))).toThrow(
      "not a count of summary comments: -1",
    );
  });
});

describe("comment planner: the limit of summary comments", () => {
  const listed = [
    finding({ title: "Low P2", start_line: 4, end_line: 4, priority: "P2", score: 45, action: "summary" }),
    finding({ title: "High P1", start_line: 5, end_line: 5, priority: "P1", score: 55, action: "summary" }),
    finding({ title: "Same score P1", start_line: 6, end_line: 6, priority: "P1", score: 45, action: "summary" }),
    finding({ title: "Stored", start_line: 7, end_line: 7, priority: "P3", score: 25, action: "stored" }),
  ];

  test("caps summary findings by score and priority rank and notes the dropped count", () => {
    const plan = planner.plan(planInput(listed, { maxSummaryComments: 2 }));

    expect(actions(plan.findings)).toEqual([
      "Low P2: stored",
      "High P1: summary",
      "Same score P1: summary",
      "Stored: stored",
    ]);

    expect(plan.counts).toEqual({ inline: 0, summary: 2, duplicate: 0, known: 0, stored: 2 });
    expect(plan.summary.limited).toBe(1);
    expect(plan.summary.body.match(/^### .*$/gm)).toEqual(["### 🟠 P1 · High P1", "### 🟠 P1 · Same score P1"]);
    expect(plan.summary.body).toContain("Findings left out of the summary by the summary comment limit: 1.");
    expect(planner.writes(plan)).toEqual([false, true, true, false]);
  });

  test("with maxSummaryComments 0 all summary findings are stored without saying nothing to report", () => {
    const plan = planner.plan(planInput(listed.slice(0, 2), { maxSummaryComments: 0 }));

    expect(plan.counts).toEqual({ inline: 0, summary: 0, duplicate: 0, known: 0, stored: 2 });
    expect(plan.summary.limited).toBe(2);
    expect(plan.summary.body).not.toContain("nothing to report");
    expect(plan.summary.body).toContain("Findings left out of the summary by the summary comment limit: 2.");
  });

  test("re-applies maxSummaryComments after refused line comments fall back to the summary", () => {
    const mix = [
      finding({ title: "Inline A", start_line: 4, end_line: 4, priority: "P0", score: 90 }),
      finding({ title: "Summary B", start_line: 5, end_line: 5, priority: "P1", score: 55, action: "summary" }),
      finding({ title: "Summary C", start_line: 6, end_line: 6, priority: "P2", score: 45, action: "summary" }),
    ];

    const plan = planner.plan(planInput(mix, { maxSummaryComments: 1 }));

    expect(actions(plan.findings)).toEqual(["Inline A: inline", "Summary B: summary", "Summary C: stored"]);

    const after = planner.afterLineComments({
      plan,
      results: [{ kind: "refused" }],
      headSha: HEAD,
      reviewed: WHOLE_CHANGE,
      maxSummaryComments: 1,
    });

    expect(actions(after.findings)).toEqual(["Inline A: summary", "Summary B: stored", "Summary C: stored"]);
    expect(after.counts).toEqual({ inline: 0, summary: 1, duplicate: 0, known: 0, stored: 2 });
    expect(after.summary.limited).toBe(2);
    expect(after.summary.body).toContain("### 🔴 P0 · Inline A");
    expect(after.summary.body).toContain("Findings left out of the summary by the summary comment limit: 2.");
  });
});

describe("comment planner: the same input gives the same plan", () => {
  const findings = [
    finding({ title: "One", start_line: 4, end_line: 4, score: 90 }),
    finding({ title: "Two", start_line: 22, end_line: 22, score: 90 }),
    finding({ title: "Three", start_line: 6, end_line: 6, score: 90 }),
    finding({ title: "Four", file: "src/untouched.ts", score: 75 }),
    finding({ title: "Five", start_line: 24, end_line: 24, score: 45, action: "summary" }),
    finding({ title: "Six", start_line: 25, end_line: 25, score: 45, action: "summary" }),
    finding({ title: "Seven", score: 10, action: "stored" }),
    unjudged({ title: "Eight" }),
    finding({ title: "Nine", file: "src/added.ts", start_line: 1, end_line: 1, score: 88 }),
  ];

  const input = planInput(findings, {
    maxInlineComments: 2,
    written: [writtenLine("src/added.ts", 1, 1)],
    partialReason: "time_budget",
  });

  test("a second run gives an equal plan", () => {
    expect(planner.plan(input)).toEqual(planner.plan(input));
    expect(JSON.stringify(planner.plan(input))).toBe(JSON.stringify(planner.plan(planInput(findings, input))));
  });

  test("the order the findings come in changes neither the comments nor an action, only the order of the findings", () => {
    const plan = planner.plan(input);

    const reversed = planner.plan({
      ...input,
      findings: [...findings].reverse(),
      written: [...input.written].reverse(),
    });

    const rotated = planner.plan({ ...input, findings: [...findings.slice(4), ...findings.slice(0, 4)] });

    for (const other of [reversed, rotated]) {
      expect(other.lineComments).toEqual(plan.lineComments);
      expect(other.summary).toEqual(plan.summary);
      expect(other.counts).toEqual(plan.counts);
      expect(actions(other.findings).sort()).toEqual(actions(plan.findings).sort());
    }

    expect(actions(plan.findings)).toEqual([
      "One: inline",
      "Two: summary",
      "Three: inline",
      "Four: summary",
      "Five: summary",
      "Six: summary",
      "Seven: stored",
      "Eight: stored",
      "Nine: suppressed_duplicate",
    ]);

    expect(actions(reversed.findings)).toEqual(actions(plan.findings).reverse());
    expect(plan.counts).toEqual({ inline: 2, summary: 4, duplicate: 1, known: 0, stored: 2 });
  });

  test("every finding has exactly one action and is written at most once", () => {
    const plan = planner.plan(input);
    const { inline, summary, duplicate, stored } = plan.counts;

    expect(plan.findings.length).toBe(findings.length);
    expect(inline + summary + duplicate + stored).toBe(findings.length);
    expect(plan.lineComments.length).toBe(inline);
    expect(plan.summary.body.match(/^### /gm)?.length).toBe(summary);

    for (const title of ["Seven", "Eight", "Nine"]) expect(plan.summary.body).not.toContain(`### 🟠 P1 · ${title}`);
  });
});

describe("comment planner: the summary of a review", () => {
  test("the summary says when the settings of the change are not in force, and when the review used the file of the change", () => {
    const target = "a".repeat(40);
    const notInForce = planner.plan(planInput([], { config: { kind: "not_in_force", targetSha: target } }));

    expect(notInForce.summary.body).toContain(
      "\n\n⚠️ This change edits `.kerpeten.yml`. Its settings are not in force: the review used the file of the base commit aaaaaaaaaaaa.\n\n",
    );

    const fromChange = planner.plan(planInput([finding()], { config: { kind: "from_change", targetSha: target } }));

    const line =
      "⚠️ The base commit aaaaaaaaaaaa has no usable `.kerpeten.yml`, so the review used the file of this change.";

    expect(fromChange.summary.body).toContain(line);

    const after = planner.afterLineComments({
      plan: fromChange,
      results: [{ kind: "written", ref: REF }],
      headSha: HEAD,
      reviewed: WHOLE_CHANGE,
      config: { kind: "from_change", targetSha: target },
    });

    expect(after.summary.body).toContain(line);
    expect(planner.plan(planInput([])).summary.body).not.toContain(".kerpeten.yml");
  });

  test("a partial review says so with its reason, and still lists its findings", () => {
    const plan = planner.plan(planInput([finding({ score: 40, action: "summary" })], { partialReason: "time_budget" }));

    expect(plan.summary.body).toContain(
      "\n\n⚠️ **Partial review:** the review stopped early (`time_budget`), so it may have missed findings.\n\n---\n\n### 🟠 P1 · Division",
    );

    expect(planner.plan(planInput([])).summary.body).not.toContain("Partial review");
  });

  test("changed files that were not reviewed are said in the plan and again after the line comments, and both keep the marker at the base", () => {
    const note =
      "⚠️ **Partial review:** changed files that were not reviewed: 2, so findings may be missing. The output of the review run lists them.";

    const plan = planner.plan(planInput([finding()], { notReviewed: 2 }));

    expect(plan.summary.body).toContain(note);
    expect(plan.summary.body).toEndWith(HELD_MARKER);

    const after = planner.afterLineComments({
      plan,
      results: [{ kind: "written", ref: REF }],
      headSha: HEAD,
      reviewed: WHOLE_CHANGE,
      notReviewed: 2,
    });

    expect(after.summary.body).toContain(note);
    expect(after.summary.body).toEndWith(HELD_MARKER);
  });

  test("the fixed texts are the English ones", () => {
    const plan = planner.plan(planInput([finding()]));

    expect(plan.lineComments[0]?.body).toContain(`\n\n**🔧 Fix**\n\nCheck b before dividing.\n\n---\n\n${NOTE}\n<!--`);
    expect(plan.summary.body).toStartWith("## Kerpeten review\n\nReviewed commit ");
  });

  test("a commit that is no commit id is refused", () => {
    expect(() => planner.plan(planInput([], { headSha: "main" }))).toThrow("a commit of 40 hex characters");
  });
});

describe("comment planner: the plan after the comments were written", () => {
  const first = finding({ title: "First", score: 90 });
  const second = finding({ title: "Second", start_line: 22, end_line: 23, score: 80 });
  const third = finding({ title: "Third", file: "src/added.ts", start_line: 1, end_line: 2, score: 70 });
  const listed = finding({ title: "Listed", start_line: 4, end_line: 4, score: 40, action: "summary" });
  const low = finding({ title: "Low", score: 15, action: "stored" });
  const before = planner.plan(planInput([third, low, first, listed, second, unjudged({ title: "Unjudged" })]));
  const basis = { headSha: HEAD, reviewed: WHOLE_CHANGE };

  test("the plan before the write has its line comments in the order of their scores", () => {
    expect(before.lineComments.map((comment) => comment.startLine)).toEqual([6, 22, 1]);
  });

  test("a written finding keeps its line and carries the ref of its comment; a refused one goes to the summary; a failed one is stored", () => {
    const after = planner.afterLineComments({
      plan: before,
      results: [{ kind: "written", ref: REF }, { kind: "refused" }, { kind: "failed" }],
      ...basis,
    });

    expect(actions(after.findings)).toEqual([
      "Third: stored",
      "Low: stored",
      "First: inline",
      "Listed: summary",
      "Second: summary",
      "Unjudged: stored",
    ]);

    expect(after.findings.map((planned) => ("comment_ref" in planned ? planned.comment_ref : undefined))).toEqual([
      undefined,
      undefined,
      REF,
      undefined,
      undefined,
      undefined,
    ]);

    expect(after.lineComments).toEqual(before.lineComments.slice(0, 1).map((comment) => ({ ...comment, ref: REF })));
    expect(after.counts).toEqual({ inline: 1, summary: 2, duplicate: 0, known: 0, stored: 3 });
  });

  test("the summary is written again: its count is the line comments that are really there, and it lists the refused finding by its score", () => {
    const after = planner.afterLineComments({
      plan: before,
      results: [{ kind: "written", ref: REF }, { kind: "refused" }, { kind: "failed" }],
      ...basis,
    });

    expect(before.summary.body).toContain("Line comments in this run: 3.");
    expect(before.summary.body).not.toContain("### 🟠 P1 · Second");

    expect(after.summary.body).toContain(`Reviewed commit ${HEAD}. Line comments in this run: 1.`);
    expect(after.summary.body.match(/^### .*$/gm)).toEqual(["### 🟠 P1 · Second", "### 🟠 P1 · Listed"]);
    expect(after.summary.body).not.toContain("### 🟠 P1 · Third");
    expect(after.summary.body).toEndWith(HELD_MARKER);
    expect(after.summary.omitted).toBe(0);
  });

  test("when every line comment fails, the summary counts the findings and does not say that nothing was found", () => {
    const plan = planner.plan(planInput([first, second]));

    const after = planner.afterLineComments({
      plan,
      results: [{ kind: "failed" }, { kind: "failed" }],
      headSha: HEAD,
      reviewed: WHOLE_CHANGE,
    });

    expect(actions(after.findings)).toEqual(["First: stored", "Second: stored"]);
    expect(after.counts).toEqual({ inline: 0, summary: 0, duplicate: 0, known: 0, stored: 2 });
    expect(after.summary.body).not.toContain("nothing to report");

    expect(after.summary.body).toContain(
      "Line comments in this run: 0.\n\n⚠️ Findings whose comment may be missing here, because writing it failed: 2. The output of the review run lists them.\n\n<!--",
    );
  });

  test("a failed line comment is counted in the summary beside the ones that are written and refused, and a refused one is not", () => {
    const after = planner.afterLineComments({
      plan: before,
      results: [{ kind: "written", ref: REF }, { kind: "refused" }, { kind: "failed" }],
      ...basis,
    });

    expect(after.summary.body).toContain(
      "Line comments in this run: 1.\n\n⚠️ Findings whose comment may be missing here, because writing it failed: 1. The output of the review run lists them.\n\n⚠️ Findings that could not be checked, so they are not written here: 1. The output of the review run lists them.\n\n---\n\n### 🟠 P1 · Second",
    );

    const refused = planner.afterLineComments({
      plan: before,
      results: [{ kind: "written", ref: REF }, { kind: "refused" }, { kind: "refused" }],
      ...basis,
    });

    expect(refused.summary.body).not.toContain("may be missing");
  });

  test("when every line comment is written the actions and the summary text stay, and each finding has its own ref", () => {
    const refs = ["github:review_comment/1", "github:review_comment/2", "github:review_comment/3"];

    const after = planner.afterLineComments({
      plan: before,
      results: refs.map((ref) => ({ kind: "written" as const, ref })),
      ...basis,
    });

    expect(actions(after.findings)).toEqual(actions(before.findings));
    expect(after.summary).toEqual(before.summary);
    expect(after.counts).toEqual(before.counts);
    expect(after.lineComments.map((comment) => comment.ref)).toEqual(refs);

    const refOf = (title: string) => {
      const found = after.findings.find((planned) => planned.title === title);

      return found !== undefined && "comment_ref" in found ? found.comment_ref : undefined;
    };

    expect([refOf("First"), refOf("Second"), refOf("Third")]).toEqual(refs);
  });

  test("the duplicates and the reason of a partial review are in the new summary as in the first", () => {
    const written = [writtenLine("src/a.ts", 22, 23)];
    const input = planInput([first, second], { written, partialReason: "time_budget" });
    const plan = planner.plan(input);

    const after = planner.afterLineComments({
      plan,
      results: [{ kind: "refused" }],
      headSha: HEAD,
      reviewed: WHOLE_CHANGE,
      partialReason: "time_budget",
    });

    expect(after.summary.body).toStartWith("## Kerpeten review\n\nReviewed commit ");
    expect(after.summary.body).toContain("Line comments in this run: 0. Findings that already had a line comment: 1.");
    expect(after.summary.body).toContain("⚠️ **Partial review:** the review stopped early (`time_budget`)");
    expect(after.summary.body).toContain("### 🟠 P1 · First");
    expect(after.counts).toEqual({ inline: 0, summary: 1, duplicate: 1, known: 0, stored: 0 });
  });

  test("results that do not fit the plan are refused", () => {
    expect(() => planner.afterLineComments({ plan: before, results: [{ kind: "refused" }], ...basis })).toThrow(
      "a plan of 3 line comments got 1 results for 3 findings on lines",
    );

    const moved = { ...before, lineComments: [...before.lineComments].reverse() };
    const results = [{ kind: "refused" as const }, { kind: "refused" as const }, { kind: "refused" as const }];

    expect(() => planner.afterLineComments({ plan: moved, results, ...basis })).toThrow(
      "line comment 1 of the plan is not the one of its finding",
    );
  });

  test("a written summary gives its ref to every finding of the summary, and to no other", () => {
    const afterLines = planner.afterLineComments({
      plan: before,
      results: [{ kind: "written", ref: REF }, { kind: "refused" }, { kind: "failed" }],
      ...basis,
    });

    const after = planner.afterSummary(afterLines, SUMMARY_REF);

    expect(
      after.findings.map((planned) => [
        planned.title,
        planned.action,
        "comment_ref" in planned ? planned.comment_ref : undefined,
      ]),
    ).toEqual([
      ["Third", "stored", undefined],
      ["Low", "stored", undefined],
      ["First", "inline", REF],
      ["Listed", "summary", SUMMARY_REF],
      ["Second", "summary", SUMMARY_REF],
      ["Unjudged", "stored", undefined],
    ]);

    expect(after.summary).toEqual({ ...afterLines.summary, ref: SUMMARY_REF });
    expect(after.counts).toEqual(afterLines.counts);
    expect(after.lineComments).toEqual(afterLines.lineComments);
  });

  test("a summary that could not be written leaves its findings stored, without a ref, and the written line comments as they are", () => {
    const afterLines = planner.afterLineComments({
      plan: before,
      results: [{ kind: "written", ref: REF }, { kind: "refused" }, { kind: "failed" }],
      ...basis,
    });

    const after = planner.afterSummary(afterLines, undefined);

    expect(actions(after.findings)).toEqual([
      "Third: stored",
      "Low: stored",
      "First: inline",
      "Listed: stored",
      "Second: stored",
      "Unjudged: stored",
    ]);

    expect(after.findings.filter((planned) => "comment_ref" in planned).map((planned) => planned.title)).toEqual([
      "First",
    ]);

    expect(after.summary.ref).toBeUndefined();
    expect(after.counts).toEqual({ inline: 1, summary: 0, duplicate: 0, known: 0, stored: 5 });
  });

  test("a finding the summary text leaves out for its length gets no ref and is stored; the ones it shows carry the ref", () => {
    const long = "x".repeat(9_000);
    const titles = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"];

    const many = titles.map((title, index) =>
      finding({
        title,
        body: `${title} ${long}`,
        start_line: index + 1,
        end_line: index + 1,
        score: 49 - index,
        action: "summary",
      }),
    );

    const plan = planner.afterLineComments({
      plan: planner.plan(planInput([...many].reverse())),
      results: [],
      ...basis,
    });

    const shown = titles.filter((title) => plan.summary.body.includes(`### 🟠 P1 · ${title}\n`));
    const left = titles.slice(shown.length);

    expect(plan.summary.omitted).toBeGreaterThan(0);
    expect(shown.length).toBe(titles.length - plan.summary.omitted);
    expect(shown).toEqual(titles.slice(0, shown.length));

    expect(plan.summary.body).toContain(
      `Findings not shown here, because the comment would be too long: ${left.length}.`,
    );

    const after = planner.afterSummary(plan, SUMMARY_REF);
    const byTitle = new Map(after.findings.map((planned) => [planned.title, planned]));

    for (const title of shown) {
      expect(byTitle.get(title)).toMatchObject({ action: "summary", comment_ref: SUMMARY_REF });
    }

    for (const title of left) {
      expect(byTitle.get(title)?.action).toBe("stored");
      expect("comment_ref" in (byTitle.get(title) ?? {})).toBe(false);
    }

    expect(after.counts).toEqual({ inline: 0, summary: shown.length, duplicate: 0, known: 0, stored: left.length });
    expect(after.summary).toEqual({ ...plan.summary, ref: SUMMARY_REF });
    expect(after.findings.map((planned) => planned.title)).toEqual([...titles].reverse());
  });

  test("a plan says for every finding whether it writes its text: on its lines, or in the summary when the text shows it", () => {
    expect(planner.writes(before)).toEqual([true, false, true, true, true, false]);

    expect(actions(before.findings)).toEqual([
      "Third: inline",
      "Low: stored",
      "First: inline",
      "Listed: summary",
      "Second: inline",
      "Unjudged: stored",
    ]);

    const long = "x".repeat(9_000);
    const titles = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"];

    const many = titles.map((title, index) =>
      finding({
        title,
        body: `${title} ${long}`,
        start_line: index + 1,
        end_line: index + 1,
        score: 49 - index,
        action: "summary",
      }),
    );

    const duplicate = finding({ title: "Duplicate", start_line: 22, end_line: 23 });
    const plan = planner.plan(planInput([...many, duplicate], { written: [writtenLine("src/a.ts", 22, 23)] }));
    const shown = titles.length - plan.summary.omitted;

    expect(plan.summary.omitted).toBeGreaterThan(0);
    expect(planner.writes(plan)).toEqual([...titles.map((_, index) => index < shown), false]);
    expect(planner.writes(planner.plan(planInput([])))).toEqual([]);
  });

  test("a review without findings has a summary to write, and nothing changes in its plan but the ref", () => {
    const empty = planner.plan(planInput([]));
    const afterLines = planner.afterLineComments({ plan: empty, results: [], ...basis });

    expect(afterLines).toEqual(empty);

    expect(planner.afterSummary(afterLines, SUMMARY_REF)).toEqual({
      ...empty,
      summary: { body: NOTHING, omitted: 0, ref: SUMMARY_REF },
    });
  });
});

describe("comment planner: the last reviewed commit in the marker of the summary", () => {
  const since = { fromSha: OTHER_HEAD, incremental: true };

  const basis = { headSha: HEAD, reviewed: WHOLE_CHANGE };

  const SINCE_MARKER = `<!-- kerpeten:summary v1 head=${OTHER_HEAD} -->`;

  const NOTE_SINCE = `Reviewed only the commits after ${OTHER_HEAD.slice(0, 12)}. Earlier findings are not listed again.`;

  test("a whole run moves the marker to the reviewed commit, in the plan and after every line comment was written", () => {
    const plan = planner.plan(planInput([finding(), finding({ title: "Listed", score: 40, action: "summary" })]));
    const after = planner.afterLineComments({ plan, results: [{ kind: "written", ref: REF }], ...basis });
    const refused = planner.afterLineComments({ plan, results: [{ kind: "refused" }], ...basis });

    expect(plan.summary.body).toEndWith(SUMMARY_MARKER);
    expect(after.summary.body).toEndWith(SUMMARY_MARKER);
    expect(refused.summary.body).toEndWith(SUMMARY_MARKER);
  });

  test("a line comment whose write failed keeps the marker at the commit the run started from", () => {
    const plan = planner.plan(planInput([finding()]));
    const after = planner.afterLineComments({ plan, results: [{ kind: "failed" }], ...basis });

    expect(plan.summary.body).toEndWith(SUMMARY_MARKER);
    expect(after.summary.body).toEndWith(HELD_MARKER);
  });

  test("a partial run and a run with a finding the judge could not judge keep it there too", () => {
    expect(planner.plan(planInput([finding()], { partialReason: "time_budget" })).summary.body).toEndWith(HELD_MARKER);
    expect(planner.plan(planInput([finding(), unjudged()])).summary.body).toEndWith(HELD_MARKER);
  });

  test("an incremental run says so in its summary and lists only its own findings, in the plan and after the line comments", () => {
    const listed = finding({ title: "Listed", score: 40, action: "summary" });
    const plan = planner.plan(planInput([finding(), listed], { reviewed: since }));

    const after = planner.afterLineComments({
      plan,
      results: [{ kind: "written", ref: REF }],
      headSha: HEAD,
      reviewed: since,
    });

    for (const body of [plan.summary.body, after.summary.body]) {
      expect(body).toContain(`Line comments in this run: 1.\n\n${NOTE_SINCE}\n\n---\n\n### 🟠 P1 · Listed\n`);
      expect(body).toEndWith(SUMMARY_MARKER);
    }

    expect(plan.lineComments[0]?.body).toEndWith(findingMarker(finding()));
  });

  test("an incremental run that was not whole leaves the marker at the last reviewed commit", () => {
    const partial = planner.plan(planInput([finding()], { reviewed: since, partialReason: "time_budget" }));
    const plan = planner.plan(planInput([finding()], { reviewed: since }));

    const failed = planner.afterLineComments({
      plan,
      results: [{ kind: "failed" }],
      headSha: HEAD,
      reviewed: since,
    });

    expect(partial.summary.body).toEndWith(SINCE_MARKER);
    expect(failed.summary.body).toEndWith(SINCE_MARKER);
    expect(failed.summary.body).toContain(NOTE_SINCE);
  });
});

describe("comment planner: extra reviews", () => {
  const outside = { file: "src/a.ts", start_line: 90, end_line: 90 };

  test("a normal finding pushed out by a limit is not shown, so the extra finding of the same defect is written", () => {
    const shown = finding({ ...outside, title: "First", score: 80, action: "summary" });
    const pushedOut = finding({ ...outside, title: "Second", score: 40, action: "summary" });

    const extras = extraReviewsOf(
      [extraFinding({ title: "First too" }), extraFinding({ title: "Second too" })],
      [
        [0, 2],
        [1, 3],
      ],
    );

    const plan = planner.plan(planInput([shown, pushedOut], { maxSummaryComments: 1, extras }));

    expect(actions(plan.findings)).toEqual([
      "First: summary",
      "Second: stored",
      "First too: stored",
      "Second too: inline",
    ]);

    expect(plan.findings[2]).toMatchObject({ duplicate_of: { title: "First", start_line: 90 } });
  });

  test("a normal finding whose comment is already there counts as shown", () => {
    const normal = finding({ title: "Old" });

    const plan = planner.plan(
      planInput([normal], {
        written: [writtenLine("src/a.ts", 6, 6)],
        extras: extraReviewsOf(
          [extraFinding({ title: "Old too", fingerprint: OTHER_PRINT, start_line: 7, end_line: 7 })],
          [[0, 1]],
        ),
      }),
    );

    expect(actions(plan.findings)).toEqual(["Old: suppressed_duplicate", "Old too: stored"]);
  });

  test("the normal findings are the same with and without extra findings, and come first in the summary", () => {
    const normal = [
      finding({ ...outside, title: "Low", score: 31, action: "summary" }),
      finding({ title: "High" }),
      unjudged({ title: "Unjudged" }),
    ];

    const alone = planner.plan(planInput(normal));

    const plan = planner.plan(
      planInput(normal, { extras: extraReviewsOf([extraFinding({ ...outside, title: "Extra" })], [[0, 1, 3]]) }),
    );

    expect(plan.findings.slice(0, 3)).toEqual([...alone.findings]);
    expect(plan.lineComments).toEqual([...alone.lineComments]);

    const kept = planner.plan(
      planInput(normal, { extras: extraReviewsOf([extraFinding({ ...outside, title: "Extra" })]) }),
    );

    expect([...kept.summary.body.matchAll(/^### .* · (.*)$/gm)].map((match) => match[1])).toEqual(["Low", "Extra"]);
  });

  test("the line of an extra review counts only the findings that fit in the summary", () => {
    const outside = { start_line: 900, end_line: 900, body: "word ".repeat(1_900) };
    const found = Array.from({ length: 10 }, (_, index) => extraFinding({ ...outside, title: `Extra ${index + 1}` }));
    const { summary } = planner.plan(planInput([], { extras: extraReviewsOf(found) }));
    const shown = [...summary.body.matchAll(/^### performance · /gm)].length;

    expect(summary.omitted).toBe(10 - shown);
    expect(shown).toBeGreaterThan(0);
    expect(summary.omitted).toBeGreaterThan(0);

    expect(summary.body).toContain(
      `Extra review \`performance\`: ${shown} in this summary, ${10 - shown} not written.`,
    );
  });

  test("two findings of one extra review that name the same defect are written once", () => {
    const extras = extraReviewsOf([extraFinding({ title: "A" }), extraFinding({ title: "B" })], [[0, 1]]);

    expect(actions(planner.plan(planInput([], { extras })).findings)).toEqual(["A: inline", "B: stored"]);
  });

  test("a report that is not completed holds the reviewed mark, also after the line comments", () => {
    const extras = extraReviewsOf([extraFinding()], [], { status: "partial", reviewerReason: "time_budget" });
    const plan = planner.plan(planInput([], { extras }));

    expect(plan.summary.body).toEndWith(HELD_MARKER);

    const after = planner.afterLineComments({
      plan,
      results: [{ kind: "written", ref: REF }],
      headSha: HEAD,
      reviewed: WHOLE_CHANGE,
    });

    expect(after.summary.body).toEndWith(HELD_MARKER);
    expect(after.summary.body).toContain("Extra review `performance`: 1 line comment.");
    expect(after.extraReviews).toEqual(plan.extraReviews ?? []);
  });

  test("a review that found nothing says so for the whole and for each extra review", () => {
    expect(planner.plan(planInput([], { extras: extraReviewsOf([]) })).summary.body).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${HEAD}. Line comments in this run: 0.`,
        "The review found nothing to report.",
        "Extra review `performance`: found nothing to report.",
        SUMMARY_MARKER,
      ].join("\n\n"),
    );
  });
});
