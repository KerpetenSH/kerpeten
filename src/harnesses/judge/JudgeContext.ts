import { Context, ContextBase } from "@kerpetensh/harness-kit";
import { cut, shortLine } from "../../text/text-utils.ts";
import { skillListHeading } from "../harnesses-utils.ts";
import type { ReviewerFinding } from "../review/types/review.ts";
import { judgeFileDiff } from "./judge-utils.ts";
import type { JudgeContextSpec, JudgeRequest } from "./types/judge.ts";

/**
 * The text the judge gets with its instructions: the finding, the diff of the finding's file and the extra context,
 * each in a data block. A project with skills gets their list in a block of its own, one line a skill with its id and
 * its description, so the judge can read the skill line a finding cites with `read_skill`; a request without a skill
 * gets no such block. Whatever is cut to a limit is said in the heading of its block and in the notes.
 */
@Context({
  MAX_DIFF_CHARS: 100_000,
  MAX_TEXT_CHARS: 20_000,
  MAX_EVIDENCE_ITEMS: 50,
  MAX_LINE_CHARS: 500,
  NO_DIFF: "(no diff for this file)",
  DIFF_HEADER: "diff --git ",
})
export class JudgeContext extends ContextBase<JudgeContextSpec, JudgeRequest> {
  protected sections(request: JudgeRequest, notes: string[]): readonly string[] {
    const finding = this.findingText(request.finding, notes);
    const diff = judgeFileDiff(request.patch, request.finding.file);
    const patch = cut(diff.text, this.spec.MAX_DIFF_CHARS);

    if (patch.cut) notes.push(`diff cut at ${this.spec.MAX_DIFF_CHARS} characters`);

    let heading = "Diff of the finding's file (unified, a/ is the base, b/ is the head):";

    if (!diff.found) heading = "Diff of the finding's file (no diff is given for this file; use the tools):";
    else if (patch.cut)
      heading = `Diff of the finding's file (cut at ${this.spec.MAX_DIFF_CHARS} characters; the file at the head commit holds the new code of the cut part but not its removed lines, read only the lines you need):`;

    const skills = request.skills === undefined || request.skills.listed.length === 0 ? undefined : request.skills;

    if (request.skills !== undefined && request.skills.leftOut > 0) {
      notes.push(`${request.skills.leftOut} skills left out`);
    }

    return [
      "Candidate finding:",
      this.dataBlock("finding", finding),
      "",
      heading,
      this.dataBlock("diff", diff.found ? patch.text : this.spec.NO_DIFF),
      "",
      ...(skills === undefined ? [] : [skillListHeading(skills), this.dataBlock("skills", skills.text), ""]),
      ...(request.extraContext === undefined
        ? []
        : [
            "Extra context, given by the person who started the review:",
            this.dataBlock("extra-context", request.extraContext),
            "",
          ]),
      "Try to refute the finding first. Use a tool only for a fact you still need. When you have decided, end as your instructions describe.",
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
