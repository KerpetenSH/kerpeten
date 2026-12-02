import { Service } from "@asenajs/ioc";
import judgeV1 from "../../prompts/judge/v1.md" with { type: "text" };
import judgeV2 from "../../prompts/judge/v2.md" with { type: "text" };
import judgeV3 from "../../prompts/judge/v3.md" with { type: "text" };
import judgeV4 from "../../prompts/judge/v4.md" with { type: "text" };
import judgeV5 from "../../prompts/judge/v5.md" with { type: "text" };
import judgeV6 from "../../prompts/judge/v6.md" with { type: "text" };
import reviewerV1 from "../../prompts/reviewer/v1.md" with { type: "text" };
import reviewerV2 from "../../prompts/reviewer/v2.md" with { type: "text" };
import reviewerV3 from "../../prompts/reviewer/v3.md" with { type: "text" };
import reviewerV4 from "../../prompts/reviewer/v4.md" with { type: "text" };
import reviewerV5 from "../../prompts/reviewer/v5.md" with { type: "text" };
import type { PromptRole, PromptVariables } from "./types/harnesses.ts";

/**
 * The prompts of the reviewer and the judge: the instructions each model gets as its system prompt. Every version is
 * a file under `prompts/<role>/` that is built into the binary. A harness asks for its prompt with `render`.
 */
@Service("kerpeten:prompts")
export class Prompts {
  /** A variable in a prompt file, written `{{name}}`. */
  private static readonly PLACEHOLDER = /\{\{([a-z_]+)\}\}/g;

  public readonly roles: readonly PromptRole[] = ["reviewer", "judge"];

  /** The text of every prompt file, by role and version, as it is in the file: its variables are not filled in. */
  public readonly embedded: Readonly<Record<PromptRole, Readonly<Record<string, string>>>> = {
    reviewer: { v1: reviewerV1, v2: reviewerV2, v3: reviewerV3, v4: reviewerV4, v5: reviewerV5 },
    judge: { v1: judgeV1, v2: judgeV2, v3: judgeV3, v4: judgeV4, v5: judgeV5, v6: judgeV6 },
  };

  /**
   * The versions whose model writes its answer into a notebook (`write_note`) while it works. An earlier version gets
   * its answer from a separate final call after the closing reply, as its text says.
   */
  public readonly withNotebook: Readonly<Record<PromptRole, readonly string[]>> = {
    reviewer: ["v5"],
    judge: ["v6"],
  };

  /** The version each role uses when the configuration names none. */
  public readonly current: Readonly<Record<PromptRole, string>> = {
    reviewer: "v5",
    judge: "v6",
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

  /** Whether the model of `version` writes its answer into a notebook; `template` checks that the version exists. */
  public usesNotebook(role: PromptRole, version: string): boolean {
    this.template(role, version);

    return this.withNotebook[role].includes(version);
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
