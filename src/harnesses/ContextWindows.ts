import { Service } from "@asenajs/ioc";
import type { HarnessLogger } from "@kerpetensh/harness-kit";
import type { ModelConfig } from "../capability/config/types/config.ts";
import { errorMessage } from "../text/text-utils.ts";
import type { ContextWindowQuery, PromptRole, ProviderLlm } from "./types/harnesses.ts";

/**
 * The size of the context window of a role's model in tokens: `context_window` of the config when it is set, else
 * what the provider says, else `DEFAULT_TOKENS`. A log line says which of the three it is.
 */
@Service("kerpeten:context-windows")
export class ContextWindows {
  public static readonly DEFAULT_TOKENS = 200_000;

  private static readonly LOOKUP_MS = 15_000;

  public async of(role: PromptRole, model: ModelConfig, llm: ProviderLlm, log: HarnessLogger): Promise<number> {
    const [tokens] = await this.ofAll([{ role, model, llm }], log);

    return tokens ?? ContextWindows.DEFAULT_TOKENS;
  }

  /** Resolves all queried models concurrently, deduplicating identical provider lookups within the batch. */
  public async ofAll(queries: readonly ContextWindowQuery[], log: HarnessLogger): Promise<readonly number[]> {
    const pending = new Map<string, Promise<number | undefined>>();

    const lookup = (query: ContextWindowQuery): Promise<number | undefined> => {
      const { role, model, llm } = query;

      if (model.context_window !== undefined || llm.contextWindow === undefined) return Promise.resolve(undefined);

      const baseUrl = "base_url" in model ? (model.base_url ?? "") : "";
      const key = `${model.provider}\0${baseUrl}\0${model.model}`;
      const existing = pending.get(key);

      if (existing !== undefined) return existing;

      const created = this.reported(role, model, llm, log);

      pending.set(key, created);

      return created;
    };

    return Promise.all(
      queries.map(async (query) => {
        const { role, model } = query;

        if (model.context_window !== undefined) {
          log.info("context window", { role, model: model.model, tokens: model.context_window, from: "config" });

          return model.context_window;
        }

        const reported = await lookup(query);

        if (reported !== undefined) {
          log.info("context window", { role, model: model.model, tokens: reported, from: "provider" });

          return reported;
        }

        log.info("context window", {
          role,
          model: model.model,
          tokens: ContextWindows.DEFAULT_TOKENS,
          from: "default",
          hint: "the provider gave no size; set context_window for the model when its window differs",
        });

        return ContextWindows.DEFAULT_TOKENS;
      }),
    );
  }

  private async reported(
    role: PromptRole,
    model: ModelConfig,
    llm: ProviderLlm,
    log: HarnessLogger,
  ): Promise<number | undefined> {
    if (llm.contextWindow === undefined) return undefined;

    try {
      return await llm.contextWindow(AbortSignal.timeout(ContextWindows.LOOKUP_MS));
    } catch (error) {
      log.warn("context window not read from the provider", { role, model: model.model, error: errorMessage(error) });

      return undefined;
    }
  }
}
