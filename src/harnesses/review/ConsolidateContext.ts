import { DataFence } from "@kerpetensh/harness-kit";
import { cut, shortLine } from "../../text/text-utils.ts";
import type { ConsolidateContextInput, ConsolidateContextSpec } from "./types/consolidate.ts";
import type { ReviewerFinding } from "./types/review.ts";

/** Formats candidate findings in nonce-marked data blocks before consolidation. */
export class ConsolidateContext {
  public static readonly SPEC: ConsolidateContextSpec = {
    MAX_TEXT_CHARS: 4_000,
    MAX_EVIDENCE_ITEMS: 20,
    MAX_LINE_CHARS: 500,
  };

  public readonly text: string;
  public readonly notes: readonly string[];

  public constructor(input: ConsolidateContextInput, nonce: string) {
    const notes: string[] = [];
    const fence = new DataFence(nonce);

    this.text = fence.render(this.sections(input, fence, notes));
    this.notes = notes;
  }

  private sections(input: ConsolidateContextInput, fence: DataFence, notes: string[]): readonly string[] {
    const spec = ConsolidateContext.SPEC;
    const title = cut(input.title, spec.MAX_TEXT_CHARS);
    const description = cut(input.description, spec.MAX_TEXT_CHARS);

    if (title.cut || description.cut) notes.push("merge request text cut");

    const entries = input.findings.map((finding, index) => this.entry(index + 1, finding, notes));

    return [
      "Merge request title:",
      fence.block("title", title.text),
      "",
      "Merge request description:",
      fence.block("description", description.text),
      "",
      "Candidate findings (numbered 1 to N):",
      fence.block("findings", entries.join("\n\n")),
      "",
      "Group only findings that describe the exact same defect with the same root cause and fix.",
    ];
  }

  private entry(number: number, finding: ReviewerFinding, notes: string[]): string {
    const spec = ConsolidateContext.SPEC;
    const title = cut(finding.title, spec.MAX_TEXT_CHARS);
    const body = cut(finding.body, spec.MAX_TEXT_CHARS);
    const fix = cut(finding.fix, spec.MAX_TEXT_CHARS);

    if (title.cut || body.cut || fix.cut) notes.push(`finding ${number} text cut`);

    const evidence = finding.evidence.slice(0, spec.MAX_EVIDENCE_ITEMS).map((item) => {
      const location = shortLine(item.location, spec.MAX_LINE_CHARS);

      return item.note === undefined ? `- ${location}` : `- ${location}: ${shortLine(item.note, spec.MAX_LINE_CHARS)}`;
    });

    if (finding.evidence.length > spec.MAX_EVIDENCE_ITEMS) notes.push(`finding ${number} evidence cut`);

    return [
      `## Finding ${number}`,
      `file: ${shortLine(finding.file, spec.MAX_LINE_CHARS)}`,
      `lines: ${finding.start_line}-${finding.end_line}`,
      `category: ${finding.category}`,
      `title: ${title.text}`,
      "body:",
      body.text,
      "fix:",
      fix.text,
      "evidence:",
      ...evidence,
    ].join("\n");
  }
}
