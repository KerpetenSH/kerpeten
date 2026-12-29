import { Inject, Service } from "@asenajs/ioc";
import { Backend } from "../../../capability/backend/Backend.ts";
import { BackendSettings } from "../../../capability/backend/BackendSettings.ts";
import type { ContextOutcome } from "../../../capability/backend/types/backend.ts";
import type { KnownMemoryNeeds, KnownMemoryResult } from "../types/review-workflow.ts";

/**
 * Reads what the team turned down on earlier merge requests from the backend. Without a backend there is nothing to
 * read; a read that fails never stops the review, and its reason is part of the result.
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

    const read: ContextOutcome =
      settings.kind === "invalid"
        ? { ok: false, reason: settings.problem }
        : await this.backend.context(settings.access, {
            identity: {
              platform: { kind: mergeRequest.kind, host: mergeRequest.host.toLowerCase() },
              project: { id: mergeRequest.projectId },
              mr: mergeRequest.number,
            },
            changed_files: [...reviewed.changedFiles],
          });

    if (!read.ok) {
      log.warn("known findings of the project not read", { reason: read.reason });

      return {
        memory: {
          known: [],
          problem: `could not be read from the backend, so a finding the team turned down before may come back: ${read.reason}`,
        },
      };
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
