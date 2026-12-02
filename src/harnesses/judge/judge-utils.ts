import { contextSpec } from "@kerpetensh/harness-kit";
import { Patch } from "../../capability/git/Patch.ts";
import { JudgeContext } from "./JudgeContext.ts";
import type { FileDiff } from "./types/judge.ts";

/**
 * The diff of `file` alone out of the whole diff `patch`, from its `diff --git` line on, and whether `patch` holds
 * one for it.
 */
export function judgeFileDiff(patch: string, file: string): FileDiff {
  const spec = contextSpec(JudgeContext);
  const kept = new Patch(patch).filter((path) => path === file);

  if (kept.startsWith(spec.DIFF_HEADER)) return { text: kept, found: true };

  const at = kept.indexOf(`\n${spec.DIFF_HEADER}`);

  return at < 0 ? { text: "", found: false } : { text: kept.slice(at + 1), found: true };
}
