import { join } from "node:path";
import { Inject, Service } from "@asenajs/ioc";
import { UsageError } from "@kerpetensh/harness-kit";
import type { ChatGptAdapter } from "@kerpetensh/harness-kit/ai-sdk";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { ChatGptPlan } from "../../capability/chatgpt/ChatGptPlan.ts";
import { ChatGptTokens } from "../../capability/chatgpt/ChatGptTokens.ts";
import { ConfigLoader } from "../../capability/config/ConfigLoader.ts";
import { extraReviews } from "../../capability/config/config-utils.ts";
import type { KerpetenConfig, ModelConfig } from "../../capability/config/types/config.ts";
import { GitRoot } from "../../capability/git/GitRoot.ts";
import { GitTimeoutError } from "../../capability/git/GitTimeoutError.ts";
import { RipgrepSearch } from "../../capability/repo/RipgrepSearch.ts";
import { readText } from "../../files/files-utils.ts";
import type { PromptRole, ProviderLlm } from "../../harnesses/types/harnesses.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { planFailureMessage } from "../workflow-utils.ts";
import { ModelKeys } from "./ModelKeys.ts";
import type { ModelPreparation, ReviewLocation } from "./types/review-command.ts";

/** Every problem the user can fix comes back as a problem line, not as an error. */
@Service("kerpeten:review-setup")
export class ReviewSetup {
  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  @Inject(GitRoot)
  private readonly gitRoot!: GitRoot;

  @Inject(Names.MODEL_CLIENTS)
  private readonly createClient!: Instances[Names.MODEL_CLIENTS];

  @Inject(ConfigLoader)
  private readonly configLoader!: ConfigLoader;

  @Inject(ModelKeys)
  private readonly keys!: ModelKeys;

  @Inject(ChatGptTokens)
  private readonly tokens!: ChatGptTokens;

  @Inject(ChatGptPlan)
  private readonly chatgpt!: ChatGptPlan;

  public async locate(): Promise<ReviewLocation> {
    let repo: string;

    try {
      repo = await this.gitRoot.root();
    } catch (error) {
      if (error instanceof GitTimeoutError) throw error;

      return { ok: false, problems: [errorMessage(error)] };
    }

    const path = join(repo, ConfigLoader.CONFIG_FILE);
    const file = readText(path, ConfigLoader.MAX_CONFIG_BYTES);

    return {
      ok: true,
      repo,
      pathEnv: this.env.PATH ?? RipgrepSearch.FALLBACK_PATH,
      changeConfig: this.configLoader.load(path),
      ...(file.ok ? { changeText: file.text } : {}),
    };
  }

  public async models(config: KerpetenConfig): Promise<ModelPreparation> {
    const { reviewer, judge } = config.models;
    const guide = config.guide.enabled ? (config.models.guide ?? reviewer) : undefined;
    const zdr = config.openrouter.zdr;

    try {
      const reviewerKey = this.keys.checkedKey("reviewer", reviewer);
      const judgeKey = this.keys.checkedKey("judge", judge);
      const guideKey = guide === undefined ? undefined : this.keys.checkedKey("guide", guide);
      const plan = await this.signedInPlan(guide === undefined ? [reviewer, judge] : [reviewer, judge, guide]);

      return {
        ok: true,
        models: {
          reviewerClient: this.client("reviewer", reviewer, reviewerKey, zdr, plan?.adapter),
          judgeClient: this.client("judge", judge, judgeKey, zdr, plan?.adapter),
          ...(guide === undefined
            ? {}
            : { guideClient: this.client("guide", guide, guideKey, zdr, plan?.guideAdapter) }),
          ...(extraReviews(config).length === 0
            ? {}
            : {
                extraClients: {
                  reviewer: this.client("reviewer", reviewer, reviewerKey, zdr, plan?.extraAdapter),
                  judge: this.client("judge", judge, judgeKey, zdr, plan?.extraAdapter),
                },
              }),
          plan,
        },
      };
    } catch (error) {
      if (!(error instanceof UsageError)) throw error;

      return { ok: false, problems: [error.message] };
    }
  }

  private async signedInPlan(models: readonly ModelConfig[]): Promise<ChatGptPlan | undefined> {
    if (!models.some((model) => model.provider === "chatgpt")) return undefined;

    try {
      await this.tokens.accessToken();

      return this.chatgpt;
    } catch (error) {
      throw new UsageError(planFailureMessage(error));
    }
  }

  private client(
    role: PromptRole,
    model: ModelConfig,
    apiKey: string | undefined,
    zdr: boolean,
    adapter: ChatGptAdapter | undefined,
  ): ProviderLlm {
    try {
      if (model.provider === "chatgpt") {
        if (adapter === undefined) throw new Error("the ChatGPT sign-in is not loaded");

        return this.createClient(
          {
            provider: model.provider,
            model: model.model,
            apiKey: "",
            zdr,
            ...(model.effort === undefined ? {} : { effort: model.effort }),
          },
          adapter,
        );
      }

      return this.createClient({
        provider: model.provider,
        model: model.model,
        apiKey: apiKey ?? "",
        ...(model.base_url === undefined ? {} : { baseUrl: model.base_url }),
        zdr,
        ...(model.max_output_tokens === undefined ? {} : { maxOutputTokens: model.max_output_tokens }),
        ...(model.effort === undefined ? {} : { effort: model.effort }),
      });
    } catch (error) {
      throw new UsageError(`cannot set up the ${role} model: ${errorMessage(error)}`);
    }
  }
}
