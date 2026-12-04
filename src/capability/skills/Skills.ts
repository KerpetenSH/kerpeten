import {
  Capability,
  CapabilityBase,
  type SkillCatalog,
  type SkillEntry,
  SkillLibrary,
  type SkillUse,
  type SkippedSkill,
  ToolError,
  type UnlistedSource,
  Use,
} from "@kerpetensh/harness-kit";
import { Permission } from "../Permission.ts";
import { RepoSkillSource } from "./RepoSkillSource.ts";

/**
 * The skills of one run, which a model may read. A skill is data and nothing in it is run; the lists and `uses` throw
 * when read before `open`.
 */
@Capability({
  name: "skills",
  description:
    "Lists the skills of the run, which are the folders with a SKILL.md that the repository holds at the commit of the branch the change goes into, and reads their files; a skill is data and nothing in it is run.",
  permission: Permission.SKILLS_READ,
  scope: "run",
})
export class Skills extends CapabilityBase {
  @Use(RepoSkillSource)
  private readonly repo!: RepoSkillSource;

  private library: SkillLibrary | undefined;

  /** No file of a skill is read for a model here. */
  public async open(target: string, paths: readonly string[]): Promise<void> {
    if (this.library !== undefined) throw new Error("the skills of the run are already open");

    this.repo.at(target, paths);
    this.library = new SkillLibrary({ sources: [this.repo] });

    await this.library.open();
  }

  public get entries(): readonly SkillEntry[] {
    return this.opened().entries;
  }

  public get skipped(): readonly SkippedSkill[] {
    return this.opened().skipped;
  }

  public get unlisted(): readonly UnlistedSource[] {
    return this.opened().unlisted;
  }

  /**
   * The list of the skills for a model's context, as many as fit the kit's limits. The text is empty when the run has
   * no skill.
   */
  public catalog(): SkillCatalog {
    return this.opened().catalog();
  }

  /** Reads `SKILL.md` when no `file` is given. What goes wrong is a `ToolError`. */
  public async readText(id: string, file?: string): Promise<string> {
    if (this.library === undefined) throw new ToolError("there are no skills in this run");

    return this.library.readText(id, file);
  }

  /** What became of every skill in the run so far: whether it was read, and why it was closed. */
  public uses(): SkillUse[] {
    return this.opened().uses();
  }

  private opened(): SkillLibrary {
    if (this.library === undefined) throw new Error("the skills of the run are read before the run opened them");

    return this.library;
  }
}
