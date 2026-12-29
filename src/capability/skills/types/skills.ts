import type { ListedSkill } from "@kerpetensh/harness-kit";
import type { BackendAccess, CentralSkill } from "../../backend/types/backend.ts";

/** The skills the organization set in the backend, and how to read their texts there. */
export interface CentralSkills {
  readonly access: BackendAccess;
  readonly skills: readonly CentralSkill[];
}

/** `taken` are the names the organization has a skill of its own for. */
export interface RepoSkillPlace {
  readonly commit: string;
  readonly folders: readonly string[];
  readonly taken: ReadonlySet<string>;
}

export interface RepoListedSkill {
  readonly root: string;
  readonly skill: ListedSkill;
}

export type RepoSkillRead =
  | { readonly ok: true; readonly skill: ListedSkill }
  | { readonly ok: false; readonly reason: string };
