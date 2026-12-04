import type { SkillListing } from "@kerpetensh/harness-kit";
import { RepoSkillSource } from "../../../src/capability/skills/RepoSkillSource.ts";

export class FailingSkillSource extends RepoSkillSource {
  public override list(): Promise<SkillListing> {
    return Promise.reject(new Error("the commit cannot be read"));
  }
}
