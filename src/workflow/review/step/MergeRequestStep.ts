import { Inject, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { PlatformChoice } from "../../../capability/platform/PlatformChoice.ts";
import { ReviewInputError } from "../../../harnesses/review/ReviewInputError.ts";
import { mergeRequestReadError } from "../review-utils.ts";
import type { ReviewedMergeRequest, ReviewTargetInput } from "../types/review-workflow.ts";

@Service()
export class MergeRequestStep {
  public static readonly TENANT_VARIABLE = "KERPETEN_TENANT";

  public static readonly DEFAULT_TENANT = "default";

  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  @Use(PlatformChoice)
  private readonly platforms!: PlatformChoice;

  public async execute(state: ReviewTargetInput) {
    if (state.mr !== undefined && state.base !== undefined) {
      throw new ReviewInputError(
        "--mr and --base do not go together: the pull request or merge request names its own base",
      );
    }

    const mergeRequest = state.mr === undefined ? undefined : await this.read(state.mr);

    if (mergeRequest !== undefined) {
      state.log.info("merge request read", {
        tenant: mergeRequest.tenant,
        platform: mergeRequest.kind,
        host: mergeRequest.host,
        project: mergeRequest.projectId,
        mr: mergeRequest.number,
        state: mergeRequest.state,
        head: mergeRequest.headSha,
        base: mergeRequest.baseSha,
      });
    }

    return { mergeRequest };
  }

  private async read(number: number): Promise<ReviewedMergeRequest> {
    try {
      const platform = await this.platforms.platform();

      return { ...(await platform.mergeRequest(number)), tenant: this.tenant() };
    } catch (error) {
      throw mergeRequestReadError(number, error);
    }
  }

  private tenant(): string {
    const named = this.env[MergeRequestStep.TENANT_VARIABLE]?.trim();

    return named === undefined || named === "" ? MergeRequestStep.DEFAULT_TENANT : named;
  }
}
