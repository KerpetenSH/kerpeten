import { contextSpec } from "@kerpetensh/harness-kit";
import { Patch } from "../../capability/git/Patch.ts";
import { JudgeContext } from "./JudgeContext.ts";
import type { FileDiff } from "./types/judge.ts";

export function judgeFileDiff(patch: string, file: string): FileDiff {
  const spec = contextSpec(JudgeContext);
  const kept = new Patch(patch).filter((path) => path === file);

  if (kept.startsWith(spec.DIFF_HEADER)) return { text: kept, found: true };

  const at = kept.indexOf(`\n${spec.DIFF_HEADER}`);

  return at < 0 ? { text: "", found: false } : { text: kept.slice(at + 1), found: true };
}
