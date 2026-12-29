import { Notebook, ToolError } from "@kerpetensh/harness-kit";
import type { KnownFindings } from "./KnownFindings.ts";
import { reviewerFinding } from "./schemas/reviewer-output-schema.ts";
import type { RefusedFinding, ReviewerFinding } from "./types/review.ts";

/** The notebook of a reviewer session. It takes no finding on a file whose known findings the model has not read. */
export class FindingNotebook extends Notebook<ReviewerFinding> {
  private readonly known: KnownFindings;
  private readonly refused = new Map<string, RefusedFinding>();
  private refusals = 0;

  public constructor(known: KnownFindings) {
    super({
      entry: reviewerFinding,
      holds: "one finding you suspect, with the fields the instructions describe for a finding",
      label: (finding) => `${finding.file}:${finding.start_line}-${finding.end_line} ${finding.title}`,
    });

    this.known = known;
  }

  /** How often a finding was refused. */
  public get refusalCount(): number {
    return this.refusals;
  }

  public override write(key: string, finding: ReviewerFinding): string {
    if (this.known.unread(finding.file)) {
      this.refusals++;
      this.refused.set(key, { finding, step: this.known.step });

      throw new ToolError(this.known.refusal(finding.file));
    }

    this.refused.delete(key);

    return super.write(key, finding);
  }

  /**
   * Saves the findings refused in the last step, for a session that ends or is compacted before the model could answer
   * the refusal: they must not be lost, and neither must a note under the same key. Gives how many it saved.
   */
  public keepUnanswered(): number {
    const open = [...this.refused].filter(([, { step }]) => step >= this.known.step - 1);

    for (const [key, { finding }] of open) super.write(this.freeKey(key), finding);

    this.refused.clear();

    return open.length;
  }

  private freeKey(key: string): string {
    let free = key;

    for (let next = 2; this.has(free); next++) free = `${key}-${next}`;

    return free;
  }
}
