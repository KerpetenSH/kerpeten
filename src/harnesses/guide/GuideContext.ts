import { DataFence } from "@kerpetensh/harness-kit";
import { shortLine } from "../../text/text-utils.ts";
import { ChangeSections } from "../review/ChangeSections.ts";
import { ReviewerContext } from "../review/ReviewerContext.ts";
import type { ListBlock } from "../review/types/review.ts";
import type { GuideContextSpec, GuideRequest, ScoredFinding } from "./types/guide.ts";

/** What a guide session is given: the change as the reviewer got it, its diff, and the findings the review publishes. */
export class GuideContext {
  public static readonly SPEC: GuideContextSpec = {
    MAX_FINDINGS: 200,
    MAX_LINE_CHARS: 500,
  };

  public readonly text: string;
  public readonly notes: readonly string[];

  public constructor(request: GuideRequest, nonce: string) {
    const notes: string[] = [];
    const fence = new DataFence(nonce);
    const blocks = new ChangeSections(ReviewerContext.SPEC, (name, body) => fence.block(name, body), "guide");
    const split = { parts: 1, oneSession: false };
    const { skills: _skills, ...change } = request.change;
    const findings = this.findingsBlock(request.findings);
    const total = request.findings.length;

    if (findings.omitted > 0) notes.push(`${findings.omitted} published findings left out`);

    this.text = fence.render([
      ...blocks.head(change, split, notes),
      ...blocks.diff(change, split, notes),
      findings.omitted > 0
        ? `Findings the review publishes (the first ${total - findings.omitted} of ${total}, the highest score first; each line is a place, a priority, a score and a title):`
        : "Findings the review publishes (each line is a place, a priority, a score and a title):",
      fence.block("published-findings", findings.text),
      "",
      "Write the guide now, into the notebook under the key guide.",
    ]);

    this.notes = notes;
  }

  private findingsBlock(findings: readonly ScoredFinding[]): ListBlock {
    const spec = GuideContext.SPEC;
    const shown = [...findings].sort((one, other) => other.score - one.score).slice(0, spec.MAX_FINDINGS);

    const lines = shown.map((finding) => {
      const place = `${shortLine(finding.file, spec.MAX_LINE_CHARS)}:${finding.start_line}-${finding.end_line}`;

      return `- ${place} ${finding.priority} score ${finding.score}: ${shortLine(finding.title, spec.MAX_LINE_CHARS)}`;
    });

    return { text: lines.length === 0 ? "(none)" : lines.join("\n"), omitted: findings.length - shown.length };
  }
}
