import { Inject, Service } from "@asenajs/ioc";
import { ChatGptAdapter } from "@kerpetensh/harness-kit/ai-sdk";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { ChatGptTokens } from "./ChatGptTokens.ts";

@Service("kerpeten:chatgpt-plan")
export class ChatGptPlan {
  public static readonly USAGE_SETTINGS_URL = "https://chatgpt.com/settings/usage";

  @Inject(ChatGptTokens)
  private readonly tokens!: ChatGptTokens;

  @Inject(Names.CHATGPT_ENDPOINTS)
  private readonly endpoints!: Instances[Names.CHATGPT_ENDPOINTS];

  private shared: ChatGptAdapter | undefined;

  public get adapter(): ChatGptAdapter {
    this.shared ??= new ChatGptAdapter({
      token: () => this.tokens.accessToken(),
      baseUrl: this.endpoints.apiBaseUrl,
    });

    return this.shared;
  }
}
