import { Inject, Service } from "@asenajs/ioc";
import { Backend } from "../../../capability/backend/Backend.ts";
import { BackendSettings } from "../../../capability/backend/BackendSettings.ts";
import { ReviewInputError } from "../../../harnesses/review/ReviewInputError.ts";
import type { KnownMemoryNeeds, KnownMemoryResult } from "../types/review-workflow.ts";

/**
 * Reads what the team turned down on earlier merge requests from the backend. It runs before any model is called: a
 * backend that is set and cannot be used stops the review, whose result would not reach it either.
 */
@Service()
export class KnownMemoryStep {
  @Inject(BackendSettings)
  private readonly settings!: BackendSettings;

  @Inject(Backend)
  private readonly backend!: Backend;

  public async execute(state: KnownMemoryNeeds): Promise<KnownMemoryResult> {
    const { mergeRequest, reviewed, log } = state;
    const settings = this.settings.read();

    if (mergeRequest === undefined || settings.kind === "none") return { memory: undefined };

    if (settings.kind === "invalid") throw new ReviewInputError(`the backend cannot be used: ${settings.problem}`);

    const read = await this.backend.context(settings.access, {
      identity: {
        platform: { kind: mergeRequest.kind, host: mergeRequest.host.toLowerCase() },
        project: { id: mergeRequest.projectId },
        mr: mergeRequest.number,
      },
      changed_files: [...reviewed.changedFiles],
    });

    if (!read.ok) {
      throw new Error(
        `the backend at ${settings.access.url} cannot be used, so the review did not start and no model was called: ${read.reason}; check its address and token and run again, or unset both to review without a backend`,
      );
    }

    const { known, truncated } = read;

    log.info("known findings of the project read", { known: known.length, truncated });

    if (!truncated) return { memory: { known } };

    log.warn("known findings of the project cut by the backend", { known: known.length });

    return {
      memory: { known, problem: `the backend gave only the first ${known.length}; the project has more` },
    };
  }
}
