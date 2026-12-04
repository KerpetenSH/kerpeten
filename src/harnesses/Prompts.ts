import { Service } from "@asenajs/ioc";
import judgeV8 from "../../prompts/judge/v8.md" with { type: "text" };
import reviewerV8 from "../../prompts/reviewer/v8.md" with { type: "text" };
import type { PromptRole, PromptVariables } from "./types/harnesses.ts";

/**
 * The system prompts of the reviewer and the judge, built into the binary from `prompts/<role>/` with the version in
 * the file name.
 */
@Service("kerpeten:prompts")
export class Prompts {
  private static readonly PLACEHOLDER = /\{\{([a-z_]+)\}\}/g;

  public readonly roles: readonly PromptRole[] = ["reviewer", "judge"];

  /** The text of every prompt file by role and version, with its variables not filled in. */
  public readonly embedded: Readonly<Record<PromptRole, Readonly<Record<string, string>>>> = {
    reviewer: { v8: reviewerV8 },
    judge: { v8: judgeV8 },
  };

  /** The version each role uses when the configuration names none. */
  public readonly current: Readonly<Record<PromptRole, string>> = {
    reviewer: "v8",
    judge: "v8",
  };

  /**
   * The text of `prompts/<role>/<version>.md` with its variables not filled in; throws when the role has no such
   * version.
   */
  public template(role: PromptRole, version: string): string {
    const versions = this.embedded[role];

    if (!Object.hasOwn(versions, version)) throw new Error(`no ${role} prompt ${version}`);

    return versions[version] as string;
  }

  /** Throws when `template` uses a variable that `variables` does not have. */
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
