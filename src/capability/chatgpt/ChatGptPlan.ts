import { Inject, Service } from "@asenajs/ioc";
import { ChatGptAdapter } from "@kerpetensh/harness-kit/ai-sdk";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { ChatGptTokens } from "./ChatGptTokens.ts";

/**
 * ChatGPT plan usage for the process: the one model adapter that every role shares, so the first plan refusal stops
 * all of them, and what to tell the user when plan usage stopped a run.
 */
@Service("kerpeten:chatgpt-plan")
export class ChatGptPlan {
  public static readonly USAGE_SETTINGS_URL = "https://chatgpt.com/settings/usage";

  @Inject(ChatGptTokens)
  private readonly tokens!: ChatGptTokens;

  @Inject(Names.CHATGPT_ENDPOINTS)
  private readonly endpoints!: Instances[Names.CHATGPT_ENDPOINTS];

  private shared: ChatGptAdapter | undefined;

  /** The adapter every role of the run shares, built on first use. */
  public get adapter(): ChatGptAdapter {
    this.shared ??= new ChatGptAdapter({
      token: () => this.tokens.accessToken(),
      baseUrl: this.endpoints.apiBaseUrl,
    });

    return this.shared;
  }
}
