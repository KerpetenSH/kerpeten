import { DataFence } from "@kerpetensh/harness-kit";
import { cut, shortLine } from "../../text/text-utils.ts";
import { ChangeSections } from "../review/ChangeSections.ts";
import { ReviewerContext } from "../review/ReviewerContext.ts";
import type { ReviewerFinding } from "../review/types/review.ts";
import type { JudgeContextSpec, JudgeFindingMessage, JudgeMessage } from "./types/judge.ts";

/**
 * One message of a judge session: the change, the diff of the finding's part, or the finding. A session sees one
 * finding at a time, so the messages of a finding are the same with or without a session of its own.
 */
export class JudgeContext {
  public static readonly SPEC: JudgeContextSpec = {
    MAX_TEXT_CHARS: 20_000,
    MAX_EVIDENCE_ITEMS: 50,
    MAX_LINE_CHARS: 500,
  };

  public readonly text: string;
  public readonly notes: readonly string[];

  public constructor(message: JudgeMessage, nonce: string) {
    const notes: string[] = [];
    const fence = new DataFence(nonce);

    this.text = fence.render(this.sections(message, fence, notes));
    this.notes = notes;
  }

  private sections(message: JudgeMessage, fence: DataFence, notes: string[]): readonly string[] {
    if (message.kind === "finding") return this.findingSections(message, fence, notes);

    const blocks = new ChangeSections(ReviewerContext.SPEC, (name, body) => fence.block(name, body), "judge");

    if (message.kind === "diff") return blocks.diff(message.change, message.split, notes);

    return [
      ...blocks.head(message.change, message.split, notes),
      "The diff and the finding come in the next messages.",
    ];
  }

  private findingSections(message: JudgeFindingMessage, fence: DataFence, notes: string[]): readonly string[] {
    const { finding, key } = message;

    return [
      "The finding to label:",
      fence.block("finding", this.findingText(finding, notes, message.compact)),
      "",
      ...(message.diffShowsFile
        ? []
        : ["The diff above holds no change of the finding's file: read the file with the tools.", ""]),
      message.compact
        ? `Use the diff first. For missing facts start with a 20-line range; widen only as needed. Write decisive evidence and one concise rationale before the labels under key ${JSON.stringify(key)}. Do not repeat the claim.`
        : `Put your labels on the finding. Look up every fact that a label needs. When you have decided, write your labels under the key ${JSON.stringify(key)} and end as your instructions describe.`,
    ];
  }

  private findingText(finding: ReviewerFinding, notes: string[], compact: boolean | undefined): string {
    const spec = JudgeContext.SPEC;
    const title = cut(finding.title, spec.MAX_TEXT_CHARS);
    const body = cut(finding.body, spec.MAX_TEXT_CHARS);
    const fix = cut(finding.fix, spec.MAX_TEXT_CHARS);

    if (title.cut || body.cut || (!compact && fix.cut)) notes.push("finding text cut");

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
      ...(compact ? [] : ["fix:", fix.text]),
      "evidence:",
      ...evidence,
    ].join("\n");
  }
}
