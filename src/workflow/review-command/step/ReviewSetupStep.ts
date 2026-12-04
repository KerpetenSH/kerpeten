import { Inject } from "@asenajs/ioc";
import { type After, ExitCode, FlowStep, FlowStepBase } from "@kerpetensh/harness-kit";
import { ReviewSetup } from "../ReviewSetup.ts";
import type { ReviewFlagStep } from "./ReviewFlagStep.ts";

/**
 * Finds the repository of the review and reads the `.kerpeten.yml` of the change, before any model is called. A
 * repository that cannot be found ends the command with 2. The file of the change is not yet in force: it gives the
 * platform the target workflow reads the merge request from, and the configuration step reads the file of the commit
 * the change goes into, which is the one in force. A file of the change that does not parse is reported there, when
 * the review needs it.
 */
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
