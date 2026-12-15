import type { JudgedFinding } from "../review/types/review.ts";
import type { GuideFinding, GuideStop, PlacedGuideInput, ReviewGuide, ScoredFinding } from "./types/guide.ts";

const NAMED_FILES = 50;

/** The findings the review publishes: labelled by the judge and written inline or in the summary. Refuted, held back and known ones are left out. */
export function publishedFindings(findings: readonly JudgedFinding[]): ScoredFinding[] {
  return findings.filter(
    (finding): finding is ScoredFinding =>
      !("judge_error" in finding) && (finding.action === "inline" || finding.action === "summary"),
  );
}

/** Each finding the review publishes goes under the stop that holds its file, the highest score first. */
export function placedGuide(input: PlacedGuideInput): ReviewGuide {
  const { output, headSha, skippedFiles, notReviewed } = input;

  const published = publishedFindings(input.findings)
    .sort((one, other) => other.score - one.score)
    .map((finding) => guideFinding(finding));

  const stops: GuideStop[] = output.stops.map((stop) => ({
    ...stop,
    findings: published.filter((finding) => stop.files.includes(finding.file)),
  }));

  const placed = new Set(output.stops.flatMap((stop) => stop.files));

  return {
    headSha,
    summary: output.summary,
    stages: output.stages,
    stops,
    mechanical: skippedFiles,
    notReviewed,
    otherFindings: published.filter((finding) => !placed.has(finding.file)),
  };
}

function guideFinding(finding: ScoredFinding): GuideFinding {
  const { file, start_line, end_line, title, priority, score } = finding;

  return { file, start_line, end_line, title, priority, score };
}

/** At most 50 of `files`, and how many more there are. */
export function namedFiles(files: readonly string[]): string {
  const shown = files.slice(0, NAMED_FILES).join(", ");
  const more = files.length - NAMED_FILES;

  return more > 0 ? `${shown} and ${more} more` : shown;
}
