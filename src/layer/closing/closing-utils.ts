import type { ClosingRecord } from "../../api/types/api.generated.ts";
import { splitLines } from "../../text/text-utils.ts";
import type { ClosingOutcome, EndedFinding, WrittenLines } from "./types/closing.ts";

/**
 * Whether the lines a finding was written on are gone from `now`, the last text of the file. Lines that only moved, or
 * changed in their spaces, are still there. Lines that `written` does not have say nothing, so they did not change.
 */
export function linesChanged(written: WrittenLines, now: string): boolean {
  const block = plainLines(written.text).slice(written.start - 1, written.end);

  if (block.length !== written.end - written.start + 1) return false;

  const lines = plainLines(now);

  return !lines.some((_, at) => block.every((line, offset) => lines[at + offset] === line));
}

/** Changed code settles a finding. A 👎 on code that stayed is a wish of the team, also when the thread was resolved. */
export function findingOutcome(signals: EndedFinding["signals"]): ClosingOutcome {
  if (signals.lines_changed) return "fixed";
  if (signals.thumbs_down) return "known";

  return signals.resolved ? "fixed" : "unanswered";
}

/** One thread for each fingerprint, with the signs of all its comments, and the findings the team turned down. */
export function closingThreads(findings: readonly EndedFinding[]): Pick<ClosingRecord, "threads" | "known"> {
  const groups = [...Map.groupBy(findings, (finding) => finding.fingerprint)];

  const threads = groups.map(([fingerprint, group]) => {
    const signals = {
      resolved: group.some((finding) => finding.signals.resolved),
      thumbs_down: group.some((finding) => finding.signals.thumbs_down),
      lines_changed: group.some((finding) => finding.signals.lines_changed),
    };

    const first = group.find((finding) => finding.known !== undefined) ?? (group[0] as EndedFinding);

    return { fingerprint, comment_ref: first.comment_ref, outcome: findingOutcome(signals), signals };
  });

  const known = groups.flatMap(([fingerprint, group], index) => {
    const turnedDown = group.find((finding) => finding.known !== undefined)?.known;

    return threads[index]?.outcome === "known" && turnedDown !== undefined ? [{ fingerprint, ...turnedDown }] : [];
  });

  return { threads, known };
}

function plainLines(text: string): string[] {
  return splitLines(text).map((line) => line.replace(/\s+/g, " ").trim());
}
