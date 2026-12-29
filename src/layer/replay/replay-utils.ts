import type { Finding, RunRecord } from "../../api/types/api.generated.ts";
import type { CandidateFinding, JudgedFinding } from "../../harnesses/review/types/review.ts";
import type { JudgedExtraReview, KnownFinding, PlaceableExtraFinding } from "../comment/types/comment.ts";
import type { ReplayedFindings } from "./types/replay.ts";

/**
 * A finding the run left out because it was already written goes on its lines: the merge request of the replay may not
 * have it. The planner leaves it out again when it is there.
 */
export function replayedFindings(record: Pick<RunRecord, "findings">): ReplayedFindings {
  const known = (finding: Finding) => finding.action === "suppressed_known";
  const normal = record.findings.filter((finding) => finding.extra_review === undefined);
  const names = [...new Set(record.findings.flatMap(({ extra_review }) => extra_review ?? []))];

  const reviews = names.map((name): JudgedExtraReview => {
    const own = record.findings.filter((finding) => finding.extra_review === name);

    return {
      report: { name, status: "completed" },
      findings: own.filter((finding) => !known(finding)).map((finding) => extraFinding(finding, name)),
      known: own.filter(known).map((finding) => ({ ...knownFinding(finding), extra_review: name })),
    };
  });

  return {
    findings: normal.filter((finding) => !known(finding)).map((finding) => normalFinding(finding)),
    known: normal.filter(known).map((finding) => knownFinding(finding)),
    ...(reviews.length === 0 ? {} : { extras: { reviews, sameDefects: [] } }),
  };
}

function claim(finding: Finding): CandidateFinding {
  const { fingerprint, file, start_line, end_line, category, title, body, fix = "", evidence } = finding;

  return { fingerprint, file, start_line, end_line, category, title, body, fix, evidence };
}

function knownFinding(finding: Finding): KnownFinding {
  return { ...claim(finding), action: "suppressed_known" };
}

function normalFinding(finding: Finding): JudgedFinding {
  if (finding.judge_error !== undefined) {
    return { ...claim(finding), judge_error: finding.judge_error, action: "stored" };
  }

  const { verdict, impact, trigger, fix_effort, origin, rationale, priority, score } = finding;
  const { judge_verdict, trigger_condition, open_question, origin_evidence, audit_reason } = finding;

  if (
    verdict === undefined ||
    verdict === "valid" ||
    verdict === "not_valid" ||
    impact === undefined ||
    trigger === undefined ||
    fix_effort === undefined ||
    origin === undefined ||
    rationale === undefined ||
    priority === undefined ||
    score === undefined
  ) {
    throw new Error(`the finding on ${finding.file}:${finding.start_line} of the run has no labels of a judge`);
  }

  return {
    ...claim(finding),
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
    action: finding.action === "stored" || finding.action === "summary" ? finding.action : "inline",
  };
}

function extraFinding(finding: Finding, name: string): JudgedExtraReview["findings"][number] {
  const { verdict, rationale } = finding;
  const base = { ...claim(finding), extra_review: name };

  if (finding.judge_error !== undefined) return { ...base, judge_error: finding.judge_error, action: "stored" };

  if (rationale === undefined || (verdict !== "valid" && verdict !== "not_valid")) {
    throw new Error(`the finding on ${finding.file}:${finding.start_line} of the extra review ${name} has no verdict`);
  }

  if (verdict === "not_valid") return { ...base, verdict, rationale, action: "stored" };

  const action: PlaceableExtraFinding["action"] =
    finding.action === "stored" || finding.action === "summary" ? finding.action : "inline";

  return { ...base, verdict, rationale, action };
}
