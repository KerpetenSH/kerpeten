import { Service } from "@asenajs/ioc";
import guideV1 from "../../prompts/guide/v1.md" with { type: "text" };
import judgeV15 from "../../prompts/judge/v15.md" with { type: "text" };
import judgeV19 from "../../prompts/judge/v19.md" with { type: "text" };
import reviewerCompactV1 from "../../prompts/reviewer/compact-v1.md" with { type: "text" };
import reviewerV14 from "../../prompts/reviewer/v14.md" with { type: "text" };
import reviewerV17 from "../../prompts/reviewer/v17.md" with { type: "text" };
import reviewerV20 from "../../prompts/reviewer/v20.md" with { type: "text" };
import type { ReviewerProfile } from "../capability/config/types/config.ts";
import type { PromptRole, PromptVariables } from "./types/harnesses.ts";

@Service("kerpeten:prompts")
export class Prompts {
  private static readonly PLACEHOLDER = /\{\{([a-z_]+)\}\}/g;

  public readonly roles: readonly PromptRole[] = ["reviewer", "judge", "guide"];

  public readonly embedded: Readonly<Record<PromptRole, Readonly<Record<string, string>>>> = {
    reviewer: {
      "compact-v1": reviewerCompactV1,
      v14: reviewerV14,
      v17: reviewerV17,
      v20: reviewerV20,
    },
    judge: { v15: judgeV15, v19: judgeV19 },
    guide: { v1: guideV1 },
  };

  public readonly current: Readonly<Record<PromptRole, string>> = {
    reviewer: "v20",
    judge: "v19",
    guide: "v1",
  };

  public readonly profiles: Readonly<Record<ReviewerProfile, string>> = {
    frontier: "v20",
    compact: "compact-v1",
  };

  public reviewerVersion(profile: ReviewerProfile | undefined = "frontier"): string {
    return this.profiles[profile];
  }

  public template(role: PromptRole, version: string): string {
    const versions = this.embedded[role];

    if (!Object.hasOwn(versions, version)) throw new Error(`no ${role} prompt ${version}`);

    return versions[version] as string;
  }

  public fill(template: string, variables: PromptVariables): string {
    return template.replace(Prompts.PLACEHOLDER, (_match, name: string) => {
      if (!Object.hasOwn(variables, name)) throw new Error(`the prompt uses an unknown variable ${name}`);

      return variables[name as keyof PromptVariables];
    });
  }

  public render(role: PromptRole, version: string, variables: PromptVariables): string {
    return this.fill(this.template(role, version), variables);
  }
}
