import { Inject, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { CandidateFilter } from "../../../harnesses/review/CandidateFilter.ts";
import { DuplicateFindings } from "../../../harnesses/review/DuplicateFindings.ts";
import type { CandidateFinding, Candidates, DropReason } from "../../../harnesses/review/types/review.ts";
import type { KnownFinding } from "../../../layer/comment/types/comment.ts";
import type { CandidateStepNeeds } from "../types/review-workflow.ts";

@Service()
export class CandidateStep {
  @Inject(DuplicateFindings)
  private readonly duplicates!: DuplicateFindings;

  @Use(CandidateFilter)
  private readonly filter!: CandidateFilter;

  public async execute(state: CandidateStepNeeds) {
    const dropped: Partial<Record<DropReason, number>> = {};
    const parts: (readonly CandidateFinding[])[] = [];
    let clipped = 0;

    for (const part of state.review.parts) {
      const filtered = await this.filter.filter(part.findings);

      for (const [reason, count] of Object.entries(filtered.dropped) as [DropReason, number][]) {
        dropped[reason] = (dropped[reason] ?? 0) + count;
      }

      clipped += filtered.clipped;
      parts.push(filtered.kept);
    }

    const unique = this.duplicates.remove(parts, state.log);
    const removed = parts.reduce((total, findings) => total + findings.length, 0) - unique.length;

    if (removed > 0) dropped.duplicate = removed;

    const thumbed = new Map<string, string>();

    for (const comment of state.thumbsDowns?.thumbed ?? []) {
      if (comment.fingerprint !== undefined && !thumbed.has(comment.fingerprint)) {
        thumbed.set(comment.fingerprint, comment.ref);
      }
    }

    const known: KnownFinding[] = [];

    const kept = unique.filter((item) => {
      const ref = thumbed.get(item.finding.fingerprint);

      if (ref !== undefined) known.push({ ...item.finding, action: "suppressed_known", comment_ref: ref });

      return ref === undefined;
    });

    if (state.thumbsDowns !== undefined) state.log.info("findings known from a thumbs-down", { known: known.length });

    const candidates: Candidates = {
      kept: kept.map((item) => item.finding),
      parts: kept.map((item) => item.part),
      dropped,
      clipped,
    };

    return { candidates, known };
  }
}
