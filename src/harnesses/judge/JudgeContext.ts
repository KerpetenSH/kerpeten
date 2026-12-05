import { Context, ContextBase, contextSpec } from "@kerpetensh/harness-kit";
import { cut, shortLine } from "../../text/text-utils.ts";
import { ChangeSections } from "../review/ChangeSections.ts";
import { ReviewerContext } from "../review/ReviewerContext.ts";
import type { ReviewerFinding } from "../review/types/review.ts";
import { patchChangesFile } from "./judge-utils.ts";
import type { JudgeContextSpec, JudgeRequest } from "./types/judge.ts";

/** The judge gets the blocks of the change that the reviewer of the finding's part got, and then the finding. */
@Context({
  MAX_TEXT_CHARS: 20_000,
  MAX_EVIDENCE_ITEMS: 50,
  MAX_LINE_CHARS: 500,
})
export class JudgeContext extends ContextBase<JudgeContextSpec, JudgeRequest> {
  protected sections(request: JudgeRequest, notes: string[]): readonly string[] {
    const { change, finding } = request;
    const limit = contextSpec(ReviewerContext).MAX_PATCH_CHARS;

    const blocks = new ChangeSections(
      contextSpec(ReviewerContext),
      (name, body) => this.dataBlock(name, body),
      "judge",
    ).sections(change, notes);

    const shown = patchChangesFile(change.patch.slice(0, limit), finding.file);

    return [
      ...blocks,
      "The finding to label:",
      this.dataBlock("finding", this.findingText(finding, notes)),
      "",
      ...(shown ? [] : ["The diff above holds no change of the finding's file: read the file with the tools.", ""]),
      "Put your labels on the finding. Look up every fact that a label needs. When you have decided, end as your instructions describe.",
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
