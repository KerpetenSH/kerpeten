import { AnswerBook, type AnswerTool } from "@kerpetensh/harness-kit";
import { judgeOutput } from "./schemas/judge-output-schema.ts";
import type { JudgeOutput } from "./types/judge.ts";

/**
 * The labels of one judge session, which the model submits with `submit_verdict`. The first submission that fits the
 * schema completes the book, so the judge's run ends with the model step that made it and the model is not asked for
 * a closing reply. A second submission in that same step replaces the first. The answer is none when the model
 * submitted nothing.
 */
export class JudgeVerdictBook extends AnswerBook<JudgeOutput> {
  public readonly tools: readonly AnswerTool[];
  private submitted: JudgeOutput | undefined;

  public constructor() {
    super();

    this.tools = [
      this.tool(
        {
          name: "submit_verdict",
          description:
            "Submit your labels for the finding, with the fields the instructions describe. Only submitted labels count. Accepted labels are final and end your work on the finding.",
          input: judgeOutput,
        },
        (labels) => {
          const replaced = this.submitted !== undefined;

          this.submitted = labels;

          return replaced ? "labels replaced" : "labels submitted";
        },
      ),
    ];
  }

  public override complete(): boolean {
    return this.submitted !== undefined;
  }

  public answer(): JudgeOutput | undefined {
    return this.submitted;
  }
}
