import { AnswerBook, type AnswerTool } from "@kerpetensh/harness-kit";
import { judgeOutput } from "./schemas/judge-output-schema.ts";
import type { JudgeOutput } from "./types/judge.ts";

/**
 * The labels of one judge session, which the model submits with `submit_verdict`. A later submission replaces the one
 * before it. The answer is the last submission, or none when the model submitted nothing.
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
            "Submit your labels for the finding, with the fields the instructions describe. Only submitted labels count; a later submission replaces the one before it.",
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

  public answer(): JudgeOutput | undefined {
    return this.submitted;
  }
}
