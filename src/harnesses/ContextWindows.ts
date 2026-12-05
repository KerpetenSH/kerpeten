import { Service } from "@asenajs/ioc";
import type { HarnessLogger } from "@kerpetensh/harness-kit";
import type { ModelConfig } from "../capability/config/types/config.ts";
import { errorMessage } from "../text/text-utils.ts";
import type { PromptRole, ProviderLlm } from "./types/harnesses.ts";

/**
 * The size of the context window of a role's model in tokens: `context_window` of the config when it is set, else
 * what the provider says, else `DEFAULT_TOKENS`. A log line says which of the three it is.
 */
@Service("kerpeten:context-windows")
export class ContextWindows {
  public static readonly DEFAULT_TOKENS = 200_000;

  private static readonly LOOKUP_MS = 15_000;

  public async of(role: PromptRole, model: ModelConfig, llm: ProviderLlm, log: HarnessLogger): Promise<number> {
    if (model.context_window !== undefined) {
      log.info("context window", { role, model: model.model, tokens: model.context_window, from: "config" });

      return model.context_window;
    }

    const reported = await this.reported(role, model, llm, log);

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
