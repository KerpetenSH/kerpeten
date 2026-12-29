import { Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { CandidateFilter } from "../../../harnesses/review/CandidateFilter.ts";
import type { Candidates, DropReason, PartFinding } from "../../../harnesses/review/types/review.ts";
import type { KnownFinding } from "../../../layer/comment/types/comment.ts";
import type { CandidateStepNeeds } from "../types/review-workflow.ts";

@Service()
export class CandidateStep {
  @Use(CandidateFilter)
  private readonly filter!: CandidateFilter;

  public async execute(state: CandidateStepNeeds) {
    const dropped: Partial<Record<DropReason, number>> = {};
    const found: PartFinding[] = [];
    let clipped = 0;

    for (const [index, part] of state.review.parts.entries()) {
      const filtered = await this.filter.filter(part.findings);

      for (const [reason, count] of Object.entries(filtered.dropped) as [DropReason, number][]) {
        dropped[reason] = (dropped[reason] ?? 0) + count;
      }

      clipped += filtered.clipped;

      for (const finding of filtered.kept) found.push({ part: index + 1, finding });
    }

    const thumbed = new Map<string, string>();

    for (const comment of state.thumbsDowns?.thumbed ?? []) {
      if (comment.fingerprint !== undefined && !thumbed.has(comment.fingerprint)) {
        thumbed.set(comment.fingerprint, comment.ref);
      }
    }

    const remembered = new Set((state.memory?.known ?? []).map((item) => item.fingerprint));
    const known: KnownFinding[] = [];

    const kept = found.filter(({ finding }) => {
      const ref = thumbed.get(finding.fingerprint);

      if (ref === undefined && !remembered.has(finding.fingerprint)) return true;

      known.push({ ...finding, action: "suppressed_known", ...(ref === undefined ? {} : { comment_ref: ref }) });

      return false;
    });

    if (state.thumbsDowns !== undefined || state.memory !== undefined) {
      state.log.info("findings known from a thumbs-down", { known: known.length });
    }

    const candidates: Candidates = {
      kept: kept.map((item) => item.finding),
      parts: kept.map((item) => item.part),
      dropped,
      clipped,
    };

    return { candidates, known };
  }
}
