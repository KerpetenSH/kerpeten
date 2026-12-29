import type { SkillUse } from "@kerpetensh/harness-kit";
import type { Finding, RunRecord, RunSkill } from "../../api/types/api.generated.ts";
import type { PlannedFinding } from "../../layer/comment/types/comment.ts";
import { storable } from "../../text/text-utils.ts";
import type { ReviewedMergeRequest, ReviewResult } from "../review/types/review-workflow.ts";
import type { ReplayFacts, RunFacts } from "./types/run-record.ts";

/** The record of a review of a merge request, as the contract of the backend has it. */
export function runRecord(result: ReviewResult, facts: RunFacts): RunRecord {
  const { mergeRequest, scope } = result;

  if (mergeRequest === undefined) throw new Error("a run record needs a merge request");

  const { reviewer, judge, guide = reviewer } = facts.config.models;
  const guided = result.usage.some((entry) => entry.role === "guide");
  const reason = partialReason(result);

  return storable({
    run_id: facts.runId,
    identity: identity(mergeRequest, facts.projectPath),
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
    ...(result.skills === undefined ? {} : { skills: result.skills.uses.map((use) => recordSkill(use)) }),
  });
}

/** The record of a replay: the run `record` with the comments of another merge request, and without a model call. */
export function replayRecord(record: RunRecord, facts: ReplayFacts): RunRecord {
  return storable({
    ...record,
    run_id: facts.runId,
    identity: identity(facts.mergeRequest, facts.projectPath),
    started_at: new Date(facts.startedAt).toISOString(),
    finished_at: new Date(facts.finishedAt).toISOString(),
    duration_ms: Math.max(0, Math.round(facts.finishedAt - facts.startedAt)),
    harness_version: facts.version,
    usage: [],
    findings: facts.findings.map((finding) => recordFinding(finding)),
    replay_of: record.run_id,
  });
}

function identity(mergeRequest: ReviewedMergeRequest, path: string): RunRecord["identity"] {
  return {
    platform: { kind: mergeRequest.kind, host: mergeRequest.host.toLowerCase() },
    project: { id: mergeRequest.projectId, path },
    mr: mergeRequest.number,
  };
}

function recordModel(model: RunFacts["config"]["models"]["judge"]): RunRecord["models"]["judge"] {
  const { provider, model: name, effort } = model;

  return { provider, model: name, ...(effort === undefined ? {} : { effort }) };
}

function recordSkill({ id, digest, read }: SkillUse): RunSkill {
  return { id, ...(digest === undefined ? {} : { digest }), read };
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
