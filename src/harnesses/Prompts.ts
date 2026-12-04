import { Service } from "@asenajs/ioc";
import judgeV8 from "../../prompts/judge/v8.md" with { type: "text" };
import reviewerV8 from "../../prompts/reviewer/v8.md" with { type: "text" };
import type { PromptRole, PromptVariables } from "./types/harnesses.ts";

/**
 * The prompts of the reviewer and the judge: the instructions each model gets as its system prompt. Each role has one
 * prompt, a file under `prompts/<role>/` that is built into the binary and keeps its version in its name. A harness
 * asks for its prompt with `render`.
 */
@Service("kerpeten:prompts")
export class Prompts {
  /** A variable in a prompt file, written `{{name}}`. */
  private static readonly PLACEHOLDER = /\{\{([a-z_]+)\}\}/g;

  public readonly roles: readonly PromptRole[] = ["reviewer", "judge"];

  /** The text of every prompt file, by role and version, as it is in the file: its variables are not filled in. */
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
   * Looks a prompt up: gives the text of the file `prompts/<role>/<version>.md` with its `{{variables}}` still in it.
   * Throws when the role has no such version, so a call of it also serves as the check that a version exists.
   */
  public template(role: PromptRole, version: string): string {
    const versions = this.embedded[role];

    if (!Object.hasOwn(versions, version)) throw new Error(`no ${role} prompt ${version}`);

    return versions[version] as string;
  }

  /**
   * Puts the values into a prompt text: every `{{name}}` in `template` becomes the value of `name` in `variables`.
   * Throws when the text uses a variable that `variables` does not have.
   */
  public fill(template: string, variables: PromptVariables): string {
    return template.replace(Prompts.PLACEHOLDER, (_match, name: string) => {
      if (!Object.hasOwn(variables, name)) throw new Error(`the prompt uses an unknown variable ${name}`);

      return variables[name as keyof PromptVariables];
    });
  }

  /**
   * Makes the prompt a model gets: looks the version's text up with `template` and puts the values in with `fill`.
   * This is the one call a harness needs for its instructions.
   */
  public render(role: PromptRole, version: string, variables: PromptVariables): string {
    return this.fill(this.template(role, version), variables);
  }
}
