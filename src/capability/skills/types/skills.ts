import type { ListedSkill } from "@kerpetensh/harness-kit";

/** Where the skills of the repository are read in a run: the commit, and the folders that hold one folder a skill. */
export interface RepoSkillPlace {
  readonly commit: string;
  readonly folders: readonly string[];
}

/** A skill the repository source listed, with `root`, the path of its folder from the repository root. */
export interface RepoListedSkill {
  readonly root: string;
  readonly skill: ListedSkill;
}

/** What the repository source made of one skill folder: the skill as it is listed, or the reason it is left out. */
export type RepoSkillRead =
  | { readonly ok: true; readonly skill: ListedSkill }
  | { readonly ok: false; readonly reason: string };
