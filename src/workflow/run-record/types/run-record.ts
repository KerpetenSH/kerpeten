import type { KerpetenConfig } from "../../../capability/config/types/config.ts";
import type { Logger } from "../../../log/Logger.ts";
import type { ReviewResult } from "../../review/types/review-workflow.ts";

export interface RunRecordNeeds extends ReviewResult {
  readonly dryRun: boolean;
  readonly startedAt: number;
  readonly config: KerpetenConfig;
  readonly configHash: string;
  readonly log: Logger;
}

/** What the record of a run says beside the result of the review. The times are milliseconds since 1970. */
export interface RunFacts {
  readonly runId: string;
  readonly projectPath: string;
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly version: string;
  readonly prompts: { readonly judge: string; readonly guide: string };
  readonly config: Pick<KerpetenConfig, "models">;
  readonly configHash: string;
}
