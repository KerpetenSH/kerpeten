import { Service } from "@asenajs/ioc";
import type { HarnessLogger } from "@kerpetensh/harness-kit";
import type { PartFinding, ReviewerFinding } from "./types/review.ts";

/**
 * Removes the findings of a split review that repeat one of an earlier part: the same file, overlapping lines and the
 * same category. Two findings of one part are never duplicates.
 */
@Service("kerpeten:duplicate-findings")
export class DuplicateFindings {
  public remove(parts: readonly (readonly ReviewerFinding[])[], log: HarnessLogger): ReviewerFinding[] {
    const kept: PartFinding[] = [];

    for (const [index, findings] of parts.entries()) {
      for (const finding of findings) {
        const earlier = kept.find((other) => other.part !== index + 1 && this.repeats(finding, other.finding));

        if (earlier === undefined) {
          kept.push({ part: index + 1, finding });

          continue;
        }

        log.info("duplicate finding removed", {
          part: index + 1,
          kept_part: earlier.part,
          file: finding.file,
          start_line: finding.start_line,
          end_line: finding.end_line,
          category: finding.category,
          title: finding.title,
          body: finding.body,
          fix: finding.fix,
          evidence: finding.evidence
            .map((item) => (item.note === undefined ? item.location : `${item.location}: ${item.note}`))
            .join("; "),
        });
      }
    }

    return kept.map((item) => item.finding);
  }

  private repeats(finding: ReviewerFinding, other: ReviewerFinding): boolean {
    return (
      finding.file === other.file &&
      finding.category === other.category &&
      finding.start_line <= other.end_line &&
      other.start_line <= finding.end_line
    );
  }
}
