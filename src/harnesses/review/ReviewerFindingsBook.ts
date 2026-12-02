import { AnswerBook, type AnswerTool, ToolError } from "@kerpetensh/harness-kit";
import { listFindingsInput, removeFindingInput } from "./schemas/finding-tools-schema.ts";
import { reviewerFinding } from "./schemas/reviewer-output-schema.ts";
import type { ReviewerFinding, ReviewerOutput } from "./types/review.ts";

/**
 * The findings of one reviewer session, which the model saves one by one as it confirms them. Each saved finding keeps
 * its number for the whole session: `remove_finding` takes one back by that number, and `list_findings` shows the ones
 * still saved. The answer is the findings still saved, in the order they were saved; a session that saved none answers
 * with an empty list.
 */
export class ReviewerFindingsBook extends AnswerBook<ReviewerOutput> {
  public readonly tools: readonly AnswerTool[];
  private readonly saved = new Map<number, ReviewerFinding>();
  private next = 1;

  public constructor() {
    super();

    this.tools = [
      this.tool(
        {
          name: "save_finding",
          description:
            "Save one finding you have confirmed. Only saved findings reach the author. The fields are those the instructions describe for a finding. Gives the finding's number.",
          input: reviewerFinding,
        },
        (finding) => this.save(finding),
      ),
      this.tool(
        {
          name: "list_findings",
          description: "List the findings saved so far, each with its number, path, lines and title.",
          input: listFindingsInput,
        },
        () => this.list(),
      ),
      this.tool(
        {
          name: "remove_finding",
          description: "Take back a saved finding by its number, for example when a later tool result disproves it.",
          input: removeFindingInput,
        },
        (input) => this.remove(input.number),
      ),
    ];
  }

  public answer(): ReviewerOutput {
    return { findings: [...this.saved.values()] };
  }

  private save(finding: ReviewerFinding): string {
    const number = this.next++;

    this.saved.set(number, finding);

    return `saved as finding ${number}; ${this.saved.size} saved`;
  }

  private list(): string {
    if (this.saved.size === 0) return "no findings saved";

    return [...this.saved.entries()]
      .map(
        ([number, finding]) => `${number}. ${finding.file}:${finding.start_line}-${finding.end_line} ${finding.title}`,
      )
      .join("\n");
  }

  private remove(number: number): string {
    if (!this.saved.delete(number)) throw new ToolError(`no saved finding has the number ${number}`);

    return `finding ${number} removed; ${this.saved.size} saved`;
  }
}
