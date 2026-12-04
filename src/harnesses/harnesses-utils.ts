import type { SkillCatalog, UsageTotals } from "@kerpetensh/harness-kit";
import type { Usage } from "../api/types/api.generated.ts";
import type { Deadlines, RunProvider, UsageEntry } from "./types/harnesses.ts";

const FINALIZE_RESERVE_MS = 5 * 60 * 1000;

export function deadlines(start: number, minutes: number): Deadlines {
  const total = minutes * 60 * 1000;

  const reserve = Math.min(FINALIZE_RESERVE_MS, Math.floor(total / 4));

  return { stepDeadline: start + total - reserve, finalizeDeadline: start + total };
}

export function usageEntry(role: Usage["role"], provider: RunProvider, model: string, totals: UsageTotals): UsageEntry {
  return {
    role,
    provider,
    model,
    input_tokens: totals.inputTokens,
    output_tokens: totals.outputTokens,
    ...(totals.cacheReadTokens === undefined ? {} : { cache_read_tokens: totals.cacheReadTokens }),
    ...(totals.cacheWriteTokens === undefined ? {} : { cache_write_tokens: totals.cacheWriteTokens }),
    calls: totals.calls,
  };
}

/**
 * The heading of the list of skills in a model's context. It says which commit's skills these are, what a line holds,
 * which tool reads a skill and, when the list is cut at its limits, how many skills it shows of how many.
 */
export function skillListHeading(catalog: SkillCatalog): string {
  const total = catalog.listed.length + catalog.leftOut;
  const shown = catalog.leftOut > 0 ? `first ${catalog.listed.length} of ${total}; ` : "";

  return `Skills of the project (${shown}as on the branch the change goes into; each line is the id of a skill and what it is about; read a skill with read_skill):`;
}
