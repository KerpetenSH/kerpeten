import type { SkillCatalog, ToolSpec, UsageTotals } from "@kerpetensh/harness-kit";
import { z } from "zod";
import { BackendSkillSource } from "../capability/skills/BackendSkillSource.ts";
import { RepoSkillSource } from "../capability/skills/RepoSkillSource.ts";
import type { Deadlines, RunProvider, UsageEntry } from "./types/harnesses.ts";

const FINALIZE_RESERVE_MS = 5 * 60 * 1000;

export function deadlines(start: number, minutes: number): Deadlines {
  const total = minutes * 60 * 1000;

  const reserve = Math.min(FINALIZE_RESERVE_MS, Math.floor(total / 4));

  return { stepDeadline: start + total - reserve, finalizeDeadline: start + total };
}

export function usageEntry(
  role: UsageEntry["role"],
  provider: RunProvider,
  model: string,
  totals: UsageTotals,
): UsageEntry {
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

/** The characters the tools of `specs` take in a model request: names, descriptions and input schemas. */
export function toolChars(specs: readonly ToolSpec[]): number {
  return specs.reduce(
    (sum, spec) => sum + spec.name.length + spec.description.length + JSON.stringify(z.toJSONSchema(spec.input)).length,
    0,
  );
}

export function skillListHeading(catalog: SkillCatalog): string {
  const total = catalog.listed.length + catalog.leftOut;
  const shown = catalog.leftOut > 0 ? `first ${catalog.listed.length} of ${total}; ` : "";

  const has = (origin: string) => catalog.listed.some((id) => id.startsWith(`${origin}:`));
  const own = [RepoSkillSource.ORIGIN, BackendSkillSource.ORIGIN];
  const repoOnly = catalog.listed.every((id) => id.startsWith(`${RepoSkillSource.ORIGIN}:`));
  const served = catalog.listed.some((id) => own.every((origin) => !id.startsWith(`${origin}:`)));

  const from = repoOnly
    ? "as on the branch the change goes into"
    : [
        `${RepoSkillSource.ORIGIN}: skills as on the branch the change goes into`,
        ...(has(BackendSkillSource.ORIGIN) ? [`${BackendSkillSource.ORIGIN}: skills set by the organization`] : []),
        ...(served ? ["the others from the MCP server their id starts with"] : []),
      ].join(", ");

  return `Skills of the project (${shown}${from}; each line is the id of a skill and what it is about; read a skill with read_skill):`;
}
