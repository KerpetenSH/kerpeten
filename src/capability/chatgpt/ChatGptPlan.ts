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

  private guide: ChatGptAdapter | undefined;

  private extra: ChatGptAdapter | undefined;

  public get adapter(): ChatGptAdapter {
    this.shared ??= this.newAdapter();

    return this.shared;
  }

  /** The guide's own adapter: a plan failure in the guide call stops the guide, never the review before it. */
  public get guideAdapter(): ChatGptAdapter {
    this.guide ??= this.newAdapter();

    return this.guide;
  }

  /** The adapter of the extra reviews: a plan failure in one stops them, never the normal review before them. */
  public get extraAdapter(): ChatGptAdapter {
    this.extra ??= this.newAdapter();

    return this.extra;
  }

  private newAdapter(): ChatGptAdapter {
    return new ChatGptAdapter({
      token: () => this.tokens.accessToken(),
      baseUrl: this.endpoints.apiBaseUrl,
    });
  }
}
