import { join } from "node:path";
import { Inject, Service } from "@asenajs/ioc";
import { UsageError } from "@kerpetensh/harness-kit";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { ChatGptPlan } from "../../capability/chatgpt/ChatGptPlan.ts";
import { ChatGptTokens } from "../../capability/chatgpt/ChatGptTokens.ts";
import { ConfigLoader } from "../../capability/config/ConfigLoader.ts";
import type { KerpetenConfig, ModelConfig } from "../../capability/config/types/config.ts";
import { GitRoot } from "../../capability/git/GitRoot.ts";
import { GitTimeoutError } from "../../capability/git/GitTimeoutError.ts";
import { RipgrepSearch } from "../../capability/repo/RipgrepSearch.ts";
import type { PromptRole, ProviderLlm } from "../../harnesses/types/harnesses.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { planFailureMessage } from "../workflow-utils.ts";
import { ModelKeys } from "./ModelKeys.ts";
import type { ModelPreparation, ReviewLocation } from "./types/review-command.ts";

/**
 * Gets a review ready before any model is called, in two parts. `locate` finds the repository around the working
 * directory and reads the `.kerpeten.yml` the working copy holds, which is the file of the change: it names the
 * platform the merge request is read from, and it is the configuration of the review only when the commit of the
 * branch the change goes into has no usable file. `models` checks the keys of both models of the configuration the
 * review uses, loads the ChatGPT sign-in when a model uses it and builds the two model clients. Every problem the user
 * can fix comes back as a problem line, not as an error.
 */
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

  /** The repository, the `PATH` of the run and the configuration file of the change, read and checked but not yet in force. */
  public async locate(): Promise<ReviewLocation> {
    let repo: string;

    try {
      repo = await this.gitRoot.root();
    } catch (error) {
      if (error instanceof GitTimeoutError) throw error;

      return { ok: false, problems: [errorMessage(error)] };
    }

    return {
      ok: true,
      repo,
      pathEnv: this.env.PATH ?? RipgrepSearch.FALLBACK_PATH,
      changeConfig: this.configLoader.load(join(repo, ConfigLoader.CONFIG_FILE)),
    };
  }

  /** The keys, the ChatGPT sign-in and the two model clients of `config`, the configuration the review uses. */
  public async models(config: KerpetenConfig): Promise<ModelPreparation> {
    const { reviewer, judge } = config.models;
    const zdr = config.openrouter.zdr;

    try {
      const reviewerKey = this.keys.checkedKey("reviewer", reviewer);
      const judgeKey = this.keys.checkedKey("judge", judge);
      const plan = await this.signedInPlan([reviewer, judge]);

      return {
        ok: true,
        models: {
          reviewerClient: this.client("reviewer", reviewer, reviewerKey, zdr, plan),
          judgeClient: this.client("judge", judge, judgeKey, zdr, plan),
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
    plan: ChatGptPlan | undefined,
  ): ProviderLlm {
    try {
      if (model.provider === "chatgpt") {
        if (plan === undefined) throw new Error("the ChatGPT sign-in is not loaded");

        return this.createClient(
          {
            provider: model.provider,
            model: model.model,
            apiKey: "",
            zdr,
            ...(model.effort === undefined ? {} : { effort: model.effort }),
          },
          plan.adapter,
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
