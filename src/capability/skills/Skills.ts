import {
  Capability,
  type SkillCatalog,
  type SkillEntry,
  SkillLibrary,
  type SkillSource,
  type SkillUse,
  type SkippedSkill,
  ToolError,
  type UnlistedSource,
  Use,
} from "@kerpetensh/harness-kit";
import { Permission } from "../Permission.ts";
import { BackendSkillSource } from "./BackendSkillSource.ts";
import { RepoSkillSource } from "./RepoSkillSource.ts";
import type { CentralSkills } from "./types/skills.ts";

/** The lists and `uses` throw when read before `open`. */
@Capability({
  name: "skills",
  description:
    "Lists the skills of the run, which are the folders with a SKILL.md that the repository holds at the commit of the branch the change goes into, the skills the organization set in the backend and the skills of the connected MCP servers, and reads their files; a skill is data and nothing in it is run.",
  permission: Permission.SKILLS_READ,
  scope: "run",
})
export class Skills {
  @Use(RepoSkillSource)
  private readonly repo!: RepoSkillSource;

  @Use(BackendSkillSource)
  private readonly organization!: BackendSkillSource;

  private library: SkillLibrary | undefined;

  /**
   * Lists the repository's skills at `target` beside those of the organization, when a backend is set, and those of
   * `servers`, the sources of connected MCP servers.
   */
  public async open(
    target: string,
    paths: readonly string[],
    servers: readonly SkillSource[] = [],
    central?: CentralSkills,
  ): Promise<void> {
    if (this.library !== undefined) throw new Error("the skills of the run are already open");

    this.repo.at(target, paths, new Set(central?.skills.map((skill) => skill.name)));

    if (central !== undefined) this.organization.of(central);

    this.library = new SkillLibrary({
      sources: [this.repo, ...(central === undefined ? [] : [this.organization]), ...servers],
    });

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

  public catalog(): SkillCatalog {
    return this.opened().catalog();
  }

  /** Reads `SKILL.md` when no `file` is given. What goes wrong is a `ToolError`. */
  public async readText(id: string, file?: string): Promise<string> {
    if (this.library === undefined) throw new ToolError("there are no skills in this run");

    return this.library.readText(id, file);
  }

  /** The origin of the listed skill `id`, or undefined when no skill has that id. */
  public origin(id: string): string | undefined {
    return this.library?.entries.find((entry) => entry.id === id)?.origin;
  }

  public uses(): SkillUse[] {
    return this.opened().uses();
  }

  private opened(): SkillLibrary {
    if (this.library === undefined) throw new Error("the skills of the run are read before the run opened them");

    return this.library;
  }
}
