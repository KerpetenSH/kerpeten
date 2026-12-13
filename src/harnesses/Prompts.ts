import { Service } from "@asenajs/ioc";
import judgeV15 from "../../prompts/judge/v15.md" with { type: "text" };
import judgeV16 from "../../prompts/judge/v16.md" with { type: "text" };
import judgeV17 from "../../prompts/judge/v17.md" with { type: "text" };
import judgeV18 from "../../prompts/judge/v18.md" with { type: "text" };
import judgeV19 from "../../prompts/judge/v19.md" with { type: "text" };
import reviewerV14 from "../../prompts/reviewer/v14.md" with { type: "text" };
import reviewerV15 from "../../prompts/reviewer/v15.md" with { type: "text" };
import reviewerV16 from "../../prompts/reviewer/v16.md" with { type: "text" };
import reviewerV17 from "../../prompts/reviewer/v17.md" with { type: "text" };
import reviewerV18 from "../../prompts/reviewer/v18.md" with { type: "text" };
import reviewerV19 from "../../prompts/reviewer/v19.md" with { type: "text" };
import type { PromptRole, PromptVariables } from "./types/harnesses.ts";

@Service("kerpeten:prompts")
export class Prompts {
  private static readonly PLACEHOLDER = /\{\{([a-z_]+)\}\}/g;

  public readonly roles: readonly PromptRole[] = ["reviewer", "judge"];

  public readonly embedded: Readonly<Record<PromptRole, Readonly<Record<string, string>>>> = {
    reviewer: {
      v14: reviewerV14,
      v15: reviewerV15,
      v16: reviewerV16,
      v17: reviewerV17,
      v18: reviewerV18,
      v19: reviewerV19,
    },
    judge: { v15: judgeV15, v16: judgeV16, v17: judgeV17, v18: judgeV18, v19: judgeV19 },
  };

  public readonly current: Readonly<Record<PromptRole, string>> = {
    reviewer: "v14",
    judge: "v15",
  };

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
