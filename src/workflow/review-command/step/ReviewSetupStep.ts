import { Inject } from "@asenajs/ioc";
import { type After, ExitCode, FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import { ReviewSetup } from "../ReviewSetup.ts";
import type { ReviewFlagStep } from "./ReviewFlagStep.ts";

@FlowStep({
  name: "review-setup",
  description:
    "Finds the repository and reads the configuration file of the change, which names the platform of the merge request; the configuration in force is read from the commit the change goes into.",
})
export class ReviewSetupStep extends FlowStepBase {
  @Inject(ReviewSetup)
  private readonly setup!: ReviewSetup;

  public async execute(_state: After<typeof ReviewFlagStep>) {
    const located = await this.setup.locate();

    if (!located.ok) {
      for (const problem of located.problems) this.command.report(problem);

      return this.end(ExitCode.USAGE);
    }

    const { repo, pathEnv, changeConfig } = located;

    return {
      repo,
      pathEnv,
      changeConfig,
      platform: changeConfig.ok ? changeConfig.config.platform : changeConfig.platform,
    };
  }
}
