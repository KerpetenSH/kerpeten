import { Capability, type SkillCatalog } from "@kerpetensh/harness-kit";
import { Permission } from "../../../src/capability/Permission.ts";
import { Skills } from "../../../src/capability/skills/Skills.ts";

@Capability({
  name: "skills",
  description: "The skills of a test, whose list throws once they are open.",
  permission: Permission.SKILLS_READ,
  scope: "run",
})
export class BrokenSkills extends Skills {
  public static readonly FAILURE = "the skill list broke";

  public override catalog(): SkillCatalog {
    throw new Error(BrokenSkills.FAILURE);
  }
}
