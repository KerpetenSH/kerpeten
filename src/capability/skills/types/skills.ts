import type { ListedSkill } from "@kerpetensh/harness-kit";

export interface RepoSkillPlace {
  readonly commit: string;
  readonly folders: readonly string[];
}

export interface RepoListedSkill {
  readonly root: string;
  readonly skill: ListedSkill;
}

export type RepoSkillRead =
  | { readonly ok: true; readonly skill: ListedSkill }
  | { readonly ok: false; readonly reason: string };
