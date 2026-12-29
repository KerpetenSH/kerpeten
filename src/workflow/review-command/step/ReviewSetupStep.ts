import { Inject, Service } from "@asenajs/ioc";
import { type After, ExitCode, type StepContext } from "@kerpetensh/harness-kit";
import { ReviewSetup } from "../ReviewSetup.ts";
import type { ReviewFlagStep } from "./ReviewFlagStep.ts";

@Service()
export class ReviewSetupStep {
  @Inject(ReviewSetup)
  private readonly setup!: ReviewSetup;

  public async execute(_state: After<typeof ReviewFlagStep>, context: StepContext) {
    const located = await this.setup.locate();

    if (!located.ok) {
      for (const problem of located.problems) context.command.report(problem);

      return context.end(ExitCode.USAGE);
    }

    const { repo, pathEnv, changeConfig, changeText } = located;

    return {
      repo,
      pathEnv,
      changeConfig,
      changeText,
      platform: changeConfig.ok ? changeConfig.config.platform : changeConfig.platform,
    };
  }
}
