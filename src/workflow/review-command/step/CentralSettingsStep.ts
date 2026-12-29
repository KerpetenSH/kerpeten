import { Inject, Service } from "@asenajs/ioc";
import { type After, ExitCode, type StepContext } from "@kerpetensh/harness-kit";
import { Backend } from "../../../capability/backend/Backend.ts";
import { BackendSettings } from "../../../capability/backend/BackendSettings.ts";
import { unusableBackend } from "../../../capability/backend/backend-utils.ts";
import type { ReviewTargetResult } from "../../review/types/review-workflow.ts";
import type { ReviewSetupStep } from "./ReviewSetupStep.ts";

/**
 * Asks the backend what the organization sets for the project of the merge request. A review of a local branch names
 * no project, so it has the settings of the repository only.
 */
@Service()
export class CentralSettingsStep {
  @Inject(BackendSettings)
  private readonly settings!: BackendSettings;

  @Inject(Backend)
  private readonly backend!: Backend;

  public async execute({ target, log }: After<typeof ReviewSetupStep> & ReviewTargetResult, context: StepContext) {
    const { mergeRequest } = target;
    const settings = this.settings.read();

    if (settings.kind === "none") return { central: undefined };

    if (mergeRequest === undefined) {
      log.info("settings of the organization not read", { reason: "a review of a local branch names no project" });

      return { central: undefined };
    }

    if (settings.kind === "invalid") {
      return context.end(context.command.fail(ExitCode.USAGE, `the backend cannot be used: ${settings.problem}`));
    }

    const { access } = settings;

    const read = await this.backend.central(access, {
      kind: mergeRequest.kind,
      host: mergeRequest.host,
      id: mergeRequest.projectId,
    });

    if (!read.ok) return context.end(context.command.fail(ExitCode.FAILED, unusableBackend(access.url, read.reason)));

    const { value } = read;

    log.info("settings of the organization read", {
      settings: Object.keys(value.config).length,
      mode: value.enforcement_mode,
      locked: value.locked_paths.length,
      rules: value.review_md !== undefined,
      skills: value.skills.length,
    });

    return { central: { access, ...value } };
  }
}
