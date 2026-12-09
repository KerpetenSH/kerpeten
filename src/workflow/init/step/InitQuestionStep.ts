import { Service } from "@asenajs/ioc";
import { type After, ExitCode, type StepContext, Use } from "@kerpetensh/harness-kit";
import { AnswerInputError } from "../../../capability/stdin/AnswerInputError.ts";
import { InitQuestions } from "../InitQuestions.ts";
import type { InitTargetStep } from "./InitTargetStep.ts";

@Service()
export class InitQuestionStep {
  @Use(InitQuestions)
  private readonly questions!: InitQuestions;

  public async execute(_state: After<typeof InitTargetStep>, context: StepContext) {
    try {
      return { answers: await this.questions.ask() };
    } catch (error) {
      if (!(error instanceof AnswerInputError)) throw error;

      return context.end(context.command.fail(ExitCode.USAGE, `${error.message}; no file was written`));
    }
  }
}
