import { Service } from "@asenajs/ioc";
import judgeV13 from "../../prompts/judge/v13.md" with { type: "text" };
import reviewerV13 from "../../prompts/reviewer/v13.md" with { type: "text" };
import type { PromptRole, PromptVariables } from "./types/harnesses.ts";

@Service("kerpeten:prompts")
export class Prompts {
  private static readonly PLACEHOLDER = /\{\{([a-z_]+)\}\}/g;

  public readonly roles: readonly PromptRole[] = ["reviewer", "judge"];

  public readonly embedded: Readonly<Record<PromptRole, Readonly<Record<string, string>>>> = {
    reviewer: { v13: reviewerV13 },
    judge: { v13: judgeV13 },
  };

  public readonly current: Readonly<Record<PromptRole, string>> = {
    reviewer: "v13",
    judge: "v13",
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
