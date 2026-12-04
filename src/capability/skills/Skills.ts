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
 * The skills of one run: folders in the Agent Skills format, each with a `SKILL.md`, that a model may read. A skill
 * is data. This capability lists and reads, and nothing in a skill is run.
 *
 * `open` is called once in a run, before any model is called. It builds the kit's `SkillLibrary` over the sources of
 * the run, which is the repository at the commit of the branch the change goes into, and lists them. The library gives
 * every skill its id, `<origin>:<path>`, reads a file whole on the first request, checks it against its listing and
 * closes a skill whose file fails; none of that is done here.
 *
 * In a run that never opened its skills there is none to read: a read is then a `ToolError`, which the model gets as
 * the outcome of its call. The lists and `uses` are the report of an opened run, so they throw when read before
 * `open`.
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

  /**
   * Lists the skills the repository holds at the commit `target` in the folders `paths`, each a path from the
   * repository root. No file of a skill is read for a model here.
   */
  public async open(target: string, paths: readonly string[]): Promise<void> {
    if (this.library !== undefined) throw new Error("the skills of the run are already open");

    this.repo.at(target, paths);
    this.library = new SkillLibrary({ sources: [this.repo] });

    await this.library.open();
  }

  /** The skills that can be read, ordered by id. */
  public get entries(): readonly SkillEntry[] {
    return this.opened().entries;
  }

  /** The skills that were found and left out, each with its reason. */
  public get skipped(): readonly SkippedSkill[] {
    return this.opened().skipped;
  }

  /** The sources that could not list their skills, each with its reason. */
  public get unlisted(): readonly UnlistedSource[] {
    return this.opened().unlisted;
  }

  /**
   * The list of the skills for a model's context: one line a skill with its id and its description, as many as fit
   * the kit's limits, and the count of the ones that did not fit. The text is empty when the run has no skill.
   */
  public catalog(): SkillCatalog {
    return this.opened().catalog();
  }

  /**
   * The text of one file of the skill `id`: its `SKILL.md` when no `file` is given. What goes wrong is a `ToolError`.
   */
  public async readText(id: string, file?: string): Promise<string> {
    if (this.library === undefined) throw new ToolError("there are no skills in this run");

    return this.library.readText(id, file);
  }

  /**
   * What became of every skill in the run so far, in the order of the ids: whether it was read, and why it was
   * closed.
   */
  public uses(): SkillUse[] {
    return this.opened().uses();
  }

  private opened(): SkillLibrary {
    if (this.library === undefined) throw new Error("the skills of the run are read before the run opened them");

    return this.library;
  }
}
