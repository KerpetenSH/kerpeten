import { Service } from "@asenajs/ioc";
import type { HarnessLogger } from "@kerpetensh/harness-kit";
import type { PartFinding, ReviewerFinding } from "./types/review.ts";

/**
 * Removes the findings of a split review that repeat a finding of an earlier part: the same file, lines that overlap
 * and the same category. The first one in part order stays. Two findings of one part are never duplicates of each
 * other, because one session reports two defects on the same lines on purpose. Every removed finding is logged with
 * all of its text, and the part of the finding it repeats.
 */
@Service("kerpeten:duplicate-findings")
export class DuplicateFindings {
  /** The findings of `parts`, one list per part in part order, without the duplicates, in part order. */
  public remove(parts: readonly (readonly ReviewerFinding[])[], log: HarnessLogger): ReviewerFinding[] {
    const kept: PartFinding[] = [];

    for (const [index, findings] of parts.entries()) {
      for (const finding of findings) {
        const earlier = kept.find(
          (other) => other.part !== index + 1 && DuplicateFindings.repeats(finding, other.finding),
        );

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

  /** Whether `finding` is about the same lines of the same file as `other`, in the same category. */
  public static repeats(finding: ReviewerFinding, other: ReviewerFinding): boolean {
    return (
      finding.file === other.file &&
      finding.category === other.category &&
      finding.start_line <= other.end_line &&
      other.start_line <= finding.end_line
    );
  }
}
