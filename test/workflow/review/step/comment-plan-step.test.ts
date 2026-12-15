import { afterEach, describe, expect, test } from "bun:test";
import type { JudgeStepResult } from "../../../../src/harnesses/judge/types/judge.ts";
import type { JudgedFinding } from "../../../../src/harnesses/review/types/review.ts";
import {
  findingCommentMarker,
  readCommentMarker,
  summaryCommentMarker,
} from "../../../../src/layer/comment/comment-utils.ts";
import type { WrittenComment } from "../../../../src/layer/comment/types/comment.ts";
import { CommentPlanStep } from "../../../../src/workflow/review/step/CommentPlanStep.ts";
import {
  candidates,
  cleanDirs,
  config,
  goodCandidate,
  repoWithBranch,
  reviewComponent,
  reviewerRun,
} from "../review-utils.ts";

afterEach(cleanDirs);

const scored: JudgedFinding = {
  ...goodCandidate,
  file: "src/a.ts",
  verdict: "verified",
  impact: "broken_core",
  trigger: "normal",
  fix_effort: "easy",
  origin: "introduced",
  priority: "P0",
  rationale: "y is never checked",
  score: 95,
  action: "inline",
};

async function scoredState(repo: string, written: readonly WrittenComment[] | undefined) {
  return { ...(await candidates(repo, [goodCandidate])), written, judged: undefined, findings: [scored] };
}

describe("comment plan flow step", () => {
  test("a review of no merge request has no comment plan", async () => {
    const { repo } = repoWithBranch();
    const step = await reviewComponent(CommentPlanStep);

    expect(step.execute(await scoredState(repo, undefined))).toEqual({ commentPlan: undefined });
  });

  test("a review of a merge request plans its comments from the diff, the commit and the configuration", async () => {
    const { repo, head } = repoWithBranch();
    const step = await reviewComponent(CommentPlanStep);
    const { commentPlan } = step.execute(await scoredState(repo, []));

    expect(commentPlan?.findings).toEqual([scored]);
    expect(commentPlan?.counts).toEqual({ inline: 1, summary: 0, duplicate: 0, known: 0, stored: 0 });

    expect(commentPlan?.lineComments.map(({ file, startLine, endLine }) => ({ file, startLine, endLine }))).toEqual([
      { file: "src/a.ts", startLine: 2, endLine: 2 },
    ]);

    expect(readCommentMarker(commentPlan?.lineComments[0]?.body ?? "")?.mark).toEqual(
      findingCommentMarker(head, "src/a.ts", 2, 2, commentPlan?.findings[0]?.fingerprint ?? "").mark,
    );

    expect(readCommentMarker(commentPlan?.summary.body ?? "")?.mark).toEqual(summaryCommentMarker(head).mark);
  });

  test("the limit of the configuration and the comments already written reach the plan, and the fixed texts stay English", async () => {
    const { repo, head } = repoWithBranch();
    const step = await reviewComponent(CommentPlanStep);
    const state = await scoredState(repo, []);

    const limited = step.execute({
      ...state,
      config: config("limits: { max_inline_comments: 0 }\ncomment_language: tr"),
    });

    expect(limited.commentPlan?.findings.map((finding) => finding.action)).toEqual(["summary"]);
    expect(limited.commentPlan?.summary.body).toStartWith("## Kerpeten review\n");

    const mark = findingCommentMarker(head, "src/a.ts", 2, 2, "e".repeat(64)).mark;
    const written = [{ kind: "line" as const, mark, ref: "github:review_comment/7", author: "the-user" }];
    const again = step.execute({ ...state, written });

    expect(again.commentPlan?.findings.map((finding) => finding.action)).toEqual(["suppressed_duplicate"]);
  });

  test("an incremental review plans its line comments on the lines of the whole change, says in the summary which commits it reviewed, and a run that was not whole keeps the marker at the commit it started from", async () => {
    const { repo, head } = repoWithBranch();
    const step = await reviewComponent(CommentPlanStep);
    const state = await scoredState(repo, []);
    const last = "c".repeat(40);

    const reviewed = {
      scope: { kind: "incremental" as const, fromSha: last },
      fromSha: last,
      patch: "",
      files: [],
      changedFiles: [],
      skippedFiles: [],
      commitMessages: "",
    };

    const { commentPlan } = step.execute({ ...state, reviewed });

    expect(commentPlan?.findings.map((finding) => finding.action)).toEqual(["inline"]);

    expect(commentPlan?.summary.body).toContain(
      `Reviewed only the commits after ${last.slice(0, 12)}. Earlier findings are not listed again.`,
    );

    expect(readCommentMarker(commentPlan?.summary.body ?? "")?.mark).toEqual(summaryCommentMarker(head).mark);

    const review = { ...reviewerRun([goodCandidate]), partialReason: "tool_call_budget" as const };
    const partial = step.execute({ ...state, reviewed, review }).commentPlan;

    expect(readCommentMarker(partial?.summary.body ?? "")?.mark).toEqual(summaryCommentMarker(last).mark);

    const whole = step.execute({ ...state, review }).commentPlan;

    expect(readCommentMarker(whole?.summary.body ?? "")?.mark).toEqual(summaryCommentMarker(state.change.baseSha).mark);
  });

  test("a review that ended early says so in the summary, with the reviewer's reason before the judge's", async () => {
    const { repo } = repoWithBranch();
    const step = await reviewComponent(CommentPlanStep);
    const state = await scoredState(repo, []);

    const judged: JudgeStepResult = {
      outcomes: [],
      usage: { role: "judge", provider: "anthropic", model: "m", input_tokens: 1, output_tokens: 1, calls: 1 },
      toolCalls: 0,
      unknownUsageCalls: 0,
      partialReason: "time_budget",
    };

    expect(step.execute({ ...state, judged }).commentPlan?.summary.body).toContain(
      "**Partial review:** the review stopped early (`time_budget`)",
    );

    const review = { ...reviewerRun([goodCandidate]), partialReason: "tool_call_budget" as const };

    expect(step.execute({ ...state, judged, review }).commentPlan?.summary.body).toContain(
      "**Partial review:** the review stopped early (`tool_call_budget`)",
    );

    expect(step.execute(state).commentPlan?.summary.body).not.toContain("Partial review");
  });

  test("a review that left changed files not reviewed counts them in the summary and keeps the marker at the base", async () => {
    const { repo } = repoWithBranch();
    const step = await reviewComponent(CommentPlanStep);
    const state = await scoredState(repo, []);

    const review = {
      ...reviewerRun([goodCandidate]),
      notReviewed: [{ path: "src/big.ts", part: 1, reason: "diff_unread" as const }],
    };

    const body = step.execute({ ...state, review }).commentPlan?.summary.body ?? "";

    expect(body).toContain(
      "⚠️ **Partial review:** changed files that were not reviewed: 1, so findings may be missing. The output of the review run lists them.",
    );

    expect(body).toEndWith(`<!-- kerpeten:summary v1 head=${state.change.baseSha} -->`);
    expect(step.execute(state).commentPlan?.summary.body).toEndWith(`head=${state.change.headSha} -->`);
  });

  test("a review that is to write and whose judge could not judge any of its findings has no comment plan; a dry run of it and a review with a judged finding have, and the summary counts the others", async () => {
    const { repo } = repoWithBranch();
    const step = await reviewComponent(CommentPlanStep);
    const state = await scoredState(repo, []);

    const {
      verdict: _v,
      impact: _i,
      trigger: _t,
      fix_effort: _e,
      origin: _o,
      priority: _p,
      rationale: _r,
      score: _s,
      ...reviewed
    } = scored;

    const unjudged: JudgedFinding = { ...reviewed, judge_error: "model_error: overloaded", action: "stored" };

    const none = [unjudged, { ...unjudged, title: "Other" }];

    expect(step.execute({ ...state, dryRun: false, findings: none })).toEqual({ commentPlan: undefined });

    const dry = step.execute({ ...state, dryRun: true, findings: none }).commentPlan;

    expect(dry?.counts).toEqual({ inline: 0, summary: 0, duplicate: 0, known: 0, stored: 2 });
    expect(dry?.summary.body).not.toContain("nothing to report");
    expect(dry?.summary.body).toContain("Findings that could not be checked, so they are not written here: 2.");

    const mixed = step.execute({
      ...state,
      dryRun: false,
      findings: [unjudged, scored, { ...unjudged, title: "Other" }],
    });

    expect(mixed.commentPlan?.findings.map((finding) => finding.action)).toEqual(["stored", "inline", "stored"]);

    expect(mixed.commentPlan?.summary.body).toContain(
      "Findings that could not be checked, so they are not written here: 2. The output of the review run lists them.",
    );

    expect(step.execute({ ...state, findings: [] }).commentPlan?.summary.body).toContain(
      "The review found nothing to report.",
    );
  });

  test("a review whose reviewer gave no result has no comment plan", async () => {
    const { repo } = repoWithBranch();
    const step = await reviewComponent(CommentPlanStep);
    const state = await scoredState(repo, []);
    const review = { ...reviewerRun([]), completed: false, error: "no structured result" };

    expect(step.execute({ ...state, review, findings: [] })).toEqual({ commentPlan: undefined });
  });
});
