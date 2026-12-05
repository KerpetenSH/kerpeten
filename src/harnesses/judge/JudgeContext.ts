import { Context, ContextBase, contextSpec } from "@kerpetensh/harness-kit";
import { cut, shortLine } from "../../text/text-utils.ts";
import { ChangeSections } from "../review/ChangeSections.ts";
import { ReviewerContext } from "../review/ReviewerContext.ts";
import type { ChangeSplit, ReviewerFinding } from "../review/types/review.ts";
import type { JudgeContextSpec, JudgeFindingMessage, JudgeMessage } from "./types/judge.ts";

/**
 * One message of a judge session. `change` and `diff` hold the blocks of the change that the reviewer of the
 * finding's part got, and `finding` gives one finding to label.
 */
@Context({
  MAX_TEXT_CHARS: 20_000,
  MAX_EVIDENCE_ITEMS: 50,
  MAX_LINE_CHARS: 500,
})
export class JudgeContext extends ContextBase<JudgeContextSpec, JudgeMessage> {
  protected sections(message: JudgeMessage, notes: string[]): readonly string[] {
    if (message.kind === "finding") return this.findingSections(message, notes);

    const blocks = new ChangeSections(
      contextSpec(ReviewerContext),
      (name, body) => this.dataBlock(name, body),
      "judge",
    );

    if (message.kind === "diff") return blocks.diff(message.change, message.split, notes);

    return [...blocks.head(message.change, message.split, notes), this.announcement(message.split, message.findings)];
  }

  private announcement(split: ChangeSplit, findings: number): string {
    if (findings === 1) return "The diff and the finding come in the next messages.";

    const parts =
      split.parts > 1
        ? " The change is split into parts by files, so the diff of a part comes before the findings of that part."
        : "";

    return `The diff comes in the next message. After it you get ${findings} findings to label, one message each: the next finding comes when the one before it has its labels.${parts}`;
  }

  private findingSections(message: JudgeFindingMessage, notes: string[]): readonly string[] {
    const { finding, key, number, count } = message;

    return [
      count > 1 ? `Finding ${number} of ${count} to label:` : "The finding to label:",
      this.dataBlock("finding", this.findingText(finding, notes)),
      "",
      ...(message.diffShowsFile
        ? []
        : ["The diff above holds no change of the finding's file: read the file with the tools.", ""]),
      `Put your labels on the finding. Look up every fact that a label needs. When you have decided, write your labels under the key ${JSON.stringify(key)} and end as your instructions describe.`,
    ];
  }

  private findingText(finding: ReviewerFinding, notes: string[]): string {
    const { spec } = this;
    const title = cut(finding.title, spec.MAX_TEXT_CHARS);
    const body = cut(finding.body, spec.MAX_TEXT_CHARS);
    const fix = cut(finding.fix, spec.MAX_TEXT_CHARS);

    if (title.cut || body.cut || fix.cut) notes.push("finding text cut");

    const shown = finding.evidence.slice(0, spec.MAX_EVIDENCE_ITEMS);
    const omitted = finding.evidence.length - shown.length;

    if (omitted > 0) notes.push(`${omitted} evidence items left out`);

    const evidence = shown.map((item) => {
      const location = shortLine(item.location, spec.MAX_LINE_CHARS);

      return item.note === undefined ? `- ${location}` : `- ${location}: ${shortLine(item.note, spec.MAX_LINE_CHARS)}`;
    });

    return [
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
