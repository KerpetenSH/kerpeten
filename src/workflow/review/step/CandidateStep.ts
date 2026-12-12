import { Inject, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { CandidateFilter } from "../../../harnesses/review/CandidateFilter.ts";
import { DuplicateFindings } from "../../../harnesses/review/DuplicateFindings.ts";
import { ReplayCandidates } from "../../../harnesses/review/ReplayCandidates.ts";
import type { Candidates, DropReason, ReviewerFinding } from "../../../harnesses/review/types/review.ts";
import type { CandidateStepNeeds } from "../types/review-workflow.ts";

@Service()
export class CandidateStep {
  @Inject(DuplicateFindings)
  private readonly duplicates!: DuplicateFindings;

  @Use(CandidateFilter)
  private readonly filter!: CandidateFilter;

  @Inject(ReplayCandidates)
  private readonly replay!: ReplayCandidates;

  public async execute(state: CandidateStepNeeds) {
    if (this.replay.on) {
      const replayed = this.replay.read(state.review.parts.length);

      state.log.info("astra replay candidates", { findings: replayed.kept.length });

      return { candidates: replayed };
    }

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

    const candidates: Candidates = {
      kept: kept.map((item) => item.finding),
      parts: kept.map((item) => item.part),
      dropped,
      clipped,
    };

    return { candidates };
  }
}
