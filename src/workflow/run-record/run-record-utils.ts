import type { Finding, RunRecord } from "../../api/types/api.generated.ts";
import type { PlannedFinding } from "../../layer/comment/types/comment.ts";
import type { ReviewResult } from "../review/types/review-workflow.ts";
import type { RunFacts } from "./types/run-record.ts";

const UNSTORABLE = "\u0000";

const REPLACEMENT = "\uFFFD";

/** The record of a review of a merge request, as the contract of the backend has it. */
export function runRecord(result: ReviewResult, facts: RunFacts): RunRecord {
  const { mergeRequest, scope } = result;

  if (mergeRequest === undefined) throw new Error("a run record needs a merge request");

  const { reviewer, judge, guide = reviewer } = facts.config.models;
  const guided = result.usage.some((entry) => entry.role === "guide");
  const reason = partialReason(result);

  return storable({
    run_id: facts.runId,
    identity: {
      platform: { kind: mergeRequest.kind, host: mergeRequest.host.toLowerCase() },
      project: { id: mergeRequest.projectId, path: facts.projectPath },
      mr: mergeRequest.number,
    },
    base_sha: result.baseSha,
    head_sha: result.headSha,
    review_scope: scope.kind,
    ...(scope.kind === "incremental"
      ? { reviewed_from_sha: scope.fromSha }
      : scope.fallback === undefined
        ? {}
        : { full_fallback_reason: scope.fallback }),
    started_at: new Date(facts.startedAt).toISOString(),
    finished_at: new Date(facts.finishedAt).toISOString(),
    duration_ms: Math.max(0, Math.round(facts.finishedAt - facts.startedAt)),
    harness_version: facts.version,
    prompt_versions: {
      reviewer: result.promptVersion,
      judge: facts.prompts.judge,
      ...(guided ? { guide: facts.prompts.guide } : {}),
    },
    config_hash: facts.configHash,
    models: {
      reviewer: {
        ...recordModel(reviewer),
        ...(reviewer.profile === undefined ? {} : { profile: reviewer.profile }),
      },
      judge: recordModel(judge),
      ...(guided ? { guide: recordModel(guide) } : {}),
    },
    usage: result.usage.map((entry) => ({ ...entry })),
    partial: reason !== undefined,
    ...(reason === undefined ? {} : { partial_reason: reason }),
    findings: result.findings.map((finding) => recordFinding(finding)),
  });
}

function recordModel(model: RunFacts["config"]["models"]["judge"]): RunRecord["models"]["judge"] {
  const { provider, model: name, effort } = model;

  return { provider, model: name, ...(effort === undefined ? {} : { effort }) };
}

function partialReason(result: ReviewResult): string | undefined {
  if (!result.partial) return undefined;

  const extra = result.extraReviews?.find((report) => report.status !== "completed");

  return (
    result.partialReason ??
    result.notReviewed[0]?.reason ??
    (extra === undefined ? "unknown" : `extra review ${extra.name}: ${extra.status}`)
  );
}

function recordFinding(finding: PlannedFinding): Finding {
  const { fingerprint, file, start_line, end_line, category, title, body, fix, action } = finding;

  const evidence = finding.evidence.map(({ location, note }) => ({
    location,
    ...(note === undefined ? {} : { note }),
  }));

  const claim = { fingerprint, file, start_line, end_line, category, title, body, fix, evidence };

  const base = { ...claim, action, ...("extra_review" in finding ? { extra_review: finding.extra_review } : {}) };

  if (finding.action === "suppressed_known") {
    return { ...base, ...(finding.comment_ref === undefined ? {} : { comment_ref: finding.comment_ref }) };
  }

  if ("judge_error" in finding) return { ...base, judge_error: finding.judge_error };

  const comment = action === "inline" || action === "summary" ? { comment_ref: postedRef(finding) } : {};

  if ("extra_review" in finding) {
    return { ...base, verdict: finding.verdict, rationale: finding.rationale, ...comment };
  }

  const { verdict, impact, trigger, fix_effort, origin, rationale, priority, score } = finding;
  const { judge_verdict, trigger_condition, open_question, origin_evidence, audit_reason } = finding;

  return {
    ...base,
    verdict,
    impact,
    trigger,
    fix_effort,
    origin,
    rationale,
    priority,
    score,
    ...(judge_verdict === undefined ? {} : { judge_verdict }),
    ...(trigger_condition === undefined ? {} : { trigger_condition }),
    ...(open_question === undefined ? {} : { open_question }),
    ...(origin_evidence === undefined ? {} : { origin_evidence }),
    ...(audit_reason === undefined ? {} : { audit_reason }),
    ...comment,
  };
}

function postedRef(finding: PlannedFinding): string {
  if ("comment_ref" in finding && finding.comment_ref !== undefined) return finding.comment_ref;

  throw new Error(
    `the finding on ${finding.file}:${finding.start_line} counts as ${finding.action} and has no comment`,
  );
}

/** The database of the backend holds no U+0000 and no lone surrogate, and the backend refuses a text with one. */
export function storable<T>(value: T): T {
  if (typeof value === "string") return value.toWellFormed().replaceAll(UNSTORABLE, REPLACEMENT) as T;

  if (Array.isArray(value)) return value.map((item) => storable(item)) as T;

  if (typeof value !== "object" || value === null) return value;

  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, storable(item)])) as T;
}
