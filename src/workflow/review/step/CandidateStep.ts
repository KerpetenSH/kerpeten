import { Inject } from "@asenajs/ioc";
import { type After, FlowStep, FlowStepBase, Use } from "@kerpetensh/harness-kit";
import { CandidateFilter } from "../../../harnesses/review/CandidateFilter.ts";
import { DuplicateFindings } from "../../../harnesses/review/DuplicateFindings.ts";
import type { DropReason, FilteredCandidates, ReviewerFinding } from "../../../harnesses/review/types/review.ts";
import type { ReviewerStep } from "./ReviewerStep.ts";

/**
 * Keeps the reviewer's findings that point at real lines of the files at HEAD and counts the dropped ones. The
 * findings of each part of a split review are checked on their own; then a finding that repeats one of an earlier part
 * is dropped as `duplicate`, before any finding goes to the judge.
 */
@FlowStep({
  name: "candidates",
  description:
    "Keeps the reviewer's findings that point at real lines of the files at HEAD, drops the findings of a split review that repeat one of an earlier part, and counts the dropped ones.",
})
export class CandidateStep extends FlowStepBase {
  @Inject(DuplicateFindings)
  private readonly duplicates!: DuplicateFindings;

  @Use(CandidateFilter)
  private readonly filter!: CandidateFilter;

  public async execute(state: After<typeof ReviewerStep>) {
    const dropped: Partial<Record<DropReason, number>> = {};
    const parts: (readonly ReviewerFinding[])[] = [];
    let clipped = 0;

    for (const part of state.review.parts) {
      const filtered = await this.filter.filter(part.findings);

      for (const [reason, count] of Object.entries(filtered.dropped) as [DropReason, number][]) {
        dropped[reason] = (dropped[reason] ?? 0) + count;
      }

      clipped += filtered.clipped;
      parts.push(filtered.kept);
    }

    const kept = this.duplicates.remove(parts, state.log);
    const removed = parts.reduce((total, findings) => total + findings.length, 0) - kept.length;

    if (removed > 0) dropped.duplicate = removed;

    const candidates: FilteredCandidates = { kept, dropped, clipped };

    return { candidates };
  }
}
