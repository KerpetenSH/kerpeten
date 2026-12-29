import { describe, expect, test } from "bun:test";
import type { KnownFinding, PlannedFinding } from "../../../src/layer/comment/types/comment.ts";
import { storable } from "../../../src/text/text-utils.ts";
import type { ReviewResult } from "../../../src/workflow/review/types/review-workflow.ts";
import { runRecord } from "../../../src/workflow/run-record/run-record-utils.ts";
import type { RunFacts } from "../../../src/workflow/run-record/types/run-record.ts";
import { contractProblems } from "./run-record-utils.ts";

const BASE = "a".repeat(40);

const HEAD = "b".repeat(40);

const facts: RunFacts = {
  runId: "01936f3e-7b1a-7cde-8f01-23456789abcd",
  projectPath: "Acme/Shop",
  startedAt: Date.UTC(2026, 11, 29, 16),
  finishedAt: Date.UTC(2026, 11, 29, 16, 1),
  version: "0.18.0",
  prompts: { judge: "v19", guide: "v1" },
  config: {
    models: {
      reviewer: { provider: "chatgpt", model: "reviewer-model", effort: "high", profile: "heavy" },
      judge: { provider: "chatgpt", model: "judge-model" },
    },
  } as RunFacts["config"],
  configHash: "c".repeat(64),
};

const claim = {
  file: "src/a.ts",
  start_line: 2,
  end_line: 3,
  category: "bug" as const,
  title: "Division by zero",
  body: "y can be 0",
  fix: "Throw.",
  evidence: [{ location: "src/a.ts:2" }, { location: "src/b.ts:1", note: "the caller" }],
  fingerprint: "d".repeat(64),
};

const labels = {
  verdict: "verified" as const,
  impact: "broken" as const,
  trigger: "unusual" as const,
  trigger_condition: "an empty cart",
  fix_effort: "easy" as const,
  origin: "introduced" as const,
  rationale: "never checked",
  priority: "P1" as const,
  score: 72.5,
};

const inline: PlannedFinding = { ...claim, ...labels, action: "inline", comment_ref: "github:review_comment/1" };

const known: KnownFinding = { ...claim, action: "suppressed_known", comment_ref: "github:review_comment/2" };

const extra: PlannedFinding = {
  ...claim,
  extra_review: "performance",
  verdict: "valid",
  rationale: "a query in a loop",
  action: "inline",
  comment_ref: "github:review_comment/3",
};

const result: ReviewResult = {
  baseSha: BASE,
  headSha: HEAD,
  changedFiles: ["src/a.ts"],
  skippedFiles: [],
  dropped: {},
  clipped: 0,
  promptVersion: "v20",
  scope: { kind: "full" },
  mergeRequest: {
    kind: "github",
    host: "GitHub.com",
    projectId: "48213",
    number: 12,
    title: "Add div",
    description: "",
    state: "open",
    headSha: HEAD,
    baseSha: BASE,
    baseRef: "main",
    closedAt: null,
    tenant: "default",
  },
  findings: [inline],
  partial: false,
  parts: [],
  notReviewed: [],
  usage: [
    { role: "reviewer", provider: "chatgpt", model: "reviewer-model", input_tokens: 10, output_tokens: 2, calls: 1 },
  ],
  toolCalls: 0,
  judgeToolCalls: 0,
};

describe("the record of a run", () => {
  test("holds the run as the contract has it", () => {
    const record = runRecord(result, facts);

    expect(contractProblems(record)).toEqual([]);

    expect(record).toEqual({
      run_id: facts.runId,
      identity: {
        platform: { kind: "github", host: "github.com" },
        project: { id: "48213", path: "Acme/Shop" },
        mr: 12,
      },
      base_sha: BASE,
      head_sha: HEAD,
      review_scope: "full",
      started_at: "2026-12-29T16:00:00.000Z",
      finished_at: "2026-12-29T16:01:00.000Z",
      duration_ms: 60_000,
      harness_version: "0.18.0",
      prompt_versions: { reviewer: "v20", judge: "v19" },
      config_hash: facts.configHash,
      models: {
        reviewer: { provider: "chatgpt", model: "reviewer-model", effort: "high", profile: "heavy" },
        judge: { provider: "chatgpt", model: "judge-model" },
      },
      usage: [...result.usage],
      partial: false,
      findings: [{ ...claim, ...labels, action: "inline", comment_ref: "github:review_comment/1" }],
    });
  });

  test("names every finding with its action: a comment_ref only where a comment is, and no label without a judge", () => {
    const { comment_ref: _ref, ...unposted } = inline as typeof inline & { comment_ref: string };

    const findings: PlannedFinding[] = [
      { ...unposted, action: "summary", comment_ref: "github:issue_comment/9" } as PlannedFinding,
      { ...unposted, action: "stored" } as PlannedFinding,
      { ...inline, action: "suppressed_duplicate" } as PlannedFinding,
      known,
      { ...claim, action: "stored", judge_error: "time_budget: no time left" },
    ];

    const record = runRecord({ ...result, findings }, facts);

    expect(contractProblems(record)).toEqual([]);

    expect(record.findings.map((finding) => [finding.action, finding.comment_ref, finding.verdict])).toEqual([
      ["summary", "github:issue_comment/9", "verified"],
      ["stored", undefined, "verified"],
      ["suppressed_duplicate", undefined, "verified"],
      ["suppressed_known", "github:review_comment/2", undefined],
      ["stored", undefined, undefined],
    ]);

    expect(record.findings.at(-1)?.judge_error).toBe("time_budget: no time left");
    expect(JSON.stringify(record)).not.toContain("null");
  });

  test("a finding that counts as posted and has no comment is an error, never a record the backend refuses", () => {
    const { comment_ref: _ref, ...lost } = inline as typeof inline & { comment_ref: string };

    expect(() => runRecord({ ...result, findings: [lost as PlannedFinding] }, facts)).toThrow("has no comment");
  });

  test("holds the findings of extra reviews with their name and the two answers of their judge", () => {
    const { comment_ref: _ref, ...unposted } = extra as typeof extra & { comment_ref: string };

    const findings: PlannedFinding[] = [
      extra,
      { ...unposted, action: "stored", verdict: "not_valid" } as PlannedFinding,
      { ...claim, extra_review: "performance", action: "stored", judge_error: "time_budget: no time left" },
      { ...known, extra_review: "performance" },
    ];

    const record = runRecord({ ...result, findings }, facts);

    expect(contractProblems(record)).toEqual([]);

    expect(record.findings).toEqual([
      {
        ...claim,
        extra_review: "performance",
        action: "inline",
        verdict: "valid",
        rationale: "a query in a loop",
        comment_ref: "github:review_comment/3",
      },
      {
        ...claim,
        extra_review: "performance",
        action: "stored",
        verdict: "not_valid",
        rationale: "a query in a loop",
      },
      { ...claim, extra_review: "performance", action: "stored", judge_error: "time_budget: no time left" },
      {
        ...claim,
        extra_review: "performance",
        action: "suppressed_known",
        comment_ref: "github:review_comment/2",
      },
    ]);
  });

  test("a finding known from an earlier merge request has no comment of this one", () => {
    const { comment_ref: _ref, ...remembered } = known;
    const record = runRecord({ ...result, findings: [remembered] }, facts);

    expect(record.findings).toEqual([{ ...claim, action: "suppressed_known" }]);
    expect(contractProblems(record)).toEqual([]);
  });

  test("says from which commit an incremental run started and why a full one fell back", () => {
    const incremental = runRecord({ ...result, scope: { kind: "incremental", fromSha: BASE } }, facts);

    expect(incremental).toMatchObject({ review_scope: "incremental", reviewed_from_sha: BASE });
    expect(contractProblems(incremental)).toEqual([]);

    expect(runRecord({ ...result, scope: { kind: "full", fallback: "base_moved" } }, facts)).toMatchObject({
      review_scope: "full",
      full_fallback_reason: "base_moved",
    });
  });

  test("a partial run always says why, also when no stage ran out of its limits", () => {
    const notReviewed = [{ path: "src/a.ts", part: 1, reason: "diff_unread" as const }];
    const extraReviews = [{ name: "performance", status: "failed" as const }];

    expect(runRecord({ ...result, partial: true, partialReason: "time_budget" }, facts).partial_reason).toBe(
      "time_budget",
    );

    expect(runRecord({ ...result, partial: true, notReviewed }, facts).partial_reason).toBe("diff_unread");

    expect(runRecord({ ...result, partial: true, extraReviews }, facts).partial_reason).toBe(
      "extra review performance: failed",
    );
  });

  test("names the skills of the review with their digest and whether a model read them", () => {
    const uses = [
      { id: "org:money", origin: "org", digest: `sha256:${"e".repeat(64)}`, read: true },
      { id: "acme:deploy", origin: "acme", read: false, closed: "the server went away" },
    ];

    const skills = { uses, skipped: [], unlisted: [], servers: [] };
    const record = runRecord({ ...result, skills }, facts);

    expect(contractProblems(record)).toEqual([]);

    expect(record.skills).toEqual([
      { id: "org:money", digest: `sha256:${"e".repeat(64)}`, read: true },
      { id: "acme:deploy", read: false },
    ]);

    expect(runRecord(result, facts)).not.toHaveProperty("skills");
  });

  test("names the model and the prompt of the guide when it was called", () => {
    const usage = [{ ...result.usage[0], role: "guide" }] as ReviewResult["usage"];
    const record = runRecord({ ...result, usage }, facts);

    expect(record.prompt_versions.guide).toBe("v1");
    expect(record.models.guide).toEqual({ provider: "chatgpt", model: "reviewer-model", effort: "high" });
    expect(contractProblems(record)).toEqual([]);
  });

  test("a text the database cannot hold gets the replacement character in place of what it cannot", () => {
    expect(storable({ a: ["x\u0000y", "\ud83d", "😀"], n: 1, t: true })).toEqual({
      a: ["x\ufffdy", "\ufffd", "😀"],
      n: 1,
      t: true,
    });

    const record = runRecord({ ...result, findings: [{ ...inline, title: "a\u0000\udc00" } as PlannedFinding] }, facts);

    expect(record.findings[0]?.title).toBe("a\ufffd\ufffd");
  });

  test("the check against the contract finds a missing field, a wrong value and a field it does not name", () => {
    const { run_id: _id, ...missing } = runRecord(result, facts);

    expect(contractProblems(missing)).not.toEqual([]);
    expect(contractProblems({ ...runRecord(result, facts), review_scope: "half" })).not.toEqual([]);
    expect(contractProblems({ ...runRecord(result, facts), outcome: "fixed" })).not.toEqual([]);

    for (const id of ["", " ", "48213\u00a0", "1".repeat(257)]) {
      const { identity, ...rest } = runRecord(result, facts);

      expect(contractProblems({ ...rest, identity: { ...identity, project: { id } } })).not.toEqual([]);
    }
  });
});
