import { Inject, Service } from "@asenajs/ioc";
import { ExitCode, type StepContext } from "@kerpetensh/harness-kit";
import { BackendSettings } from "../../../capability/backend/BackendSettings.ts";
import { Logger } from "../../../log/Logger.ts";
import { ReviewSetup } from "../../review-command/ReviewSetup.ts";
import type { CollectInput } from "../types/collect.ts";

@Service()
export class CollectSetupStep {
  @Inject(Logger)
  private readonly logger!: Logger;

  @Inject(BackendSettings)
  private readonly settings!: BackendSettings;

  @Inject(ReviewSetup)
  private readonly setup!: ReviewSetup;

  public async execute(_state: CollectInput, context: StepContext) {
    const settings = this.settings.read();

    if (settings.kind !== "set") {
      return context.end(
        context.command.fail(ExitCode.USAGE, settings.kind === "none" ? BackendSettings.NOT_SET : settings.problem),
      );
    }

    const located = await this.setup.locate();

    if (!located.ok) {
      for (const problem of located.problems) context.command.report(problem);

      return context.end(ExitCode.USAGE);
    }

    const { repo, pathEnv, changeConfig } = located;

    return {
      repo,
      pathEnv,
      platform: changeConfig.ok ? changeConfig.config.platform : changeConfig.platform,
      log: this.logger.child({ command: context.command.name }),
      access: settings.access,
    };
  }
}
