import { Inject, Scope, Service } from "@asenajs/ioc";
import {
  type SkillEntry,
  type SkillFile,
  SkillLibrary,
  type SkillListing,
  type SkillSource,
  type SkippedSkill,
} from "@kerpetensh/harness-kit";
import { Backend } from "../backend/Backend.ts";
import type { AnswerOf } from "../backend/types/backend.ts";
import { skillManifest } from "./skills-utils.ts";
import type { CentralSkills } from "./types/skills.ts";

/** The skills the organization set in the backend. Their list came with its settings; a text is read when asked for. */
@Service({ name: "kerpeten:backend-skill-source", scope: Scope.PROTOTYPE })
export class BackendSkillSource implements SkillSource {
  public static readonly ORIGIN = "org";

  public readonly origin = BackendSkillSource.ORIGIN;

  @Inject(Backend)
  private readonly backend!: Backend;

  private central: CentralSkills | undefined;

  public of(central: CentralSkills): void {
    this.central = central;
  }

  public async list(): Promise<SkillListing> {
    const skipped: SkippedSkill[] = [];

    const skills = this.expectSkills().skills.map((skill) => {
      const files: SkillFile[] = [
        { path: SkillLibrary.MANIFEST, size: skillManifest(skill, "").byteLength + skill.body_size },
      ];

      for (const { path, size, content_hash } of skill.files) {
        if (path === SkillLibrary.MANIFEST) {
          skipped.push({
            origin: this.origin,
            path: `${skill.name}/${path}`,
            reason: "the text of the skill stands for it",
          });
        } else {
          files.push({ path, size, digest: `sha256:${content_hash}` });
        }
      }

      return { path: skill.name, name: skill.name, description: skill.description, files };
    });

    return { skills, skipped };
  }

  public async read(entry: SkillEntry, file: SkillFile): Promise<Uint8Array> {
    const { access, skills } = this.expectSkills();
    const skill = skills.find((candidate) => candidate.name === entry.path);

    if (skill === undefined) throw new Error(`the organization has no skill ${entry.path}`);

    if (file.path !== SkillLibrary.MANIFEST) {
      const { content } = this.given(await this.backend.skillFile(access, skill.id, file.path));

      return new TextEncoder().encode(content);
    }

    const { body, content_hash } = this.given(await this.backend.skill(access, skill.id));

    if (content_hash !== skill.content_hash) throw new Error("the skill was changed in the backend during the review");

    return skillManifest(skill, body);
  }

  private given<T>(answer: AnswerOf<T>): T {
    if (answer.ok) return answer.value;

    throw new Error(`the backend did not give it: ${answer.reason}`);
  }

  private expectSkills(): CentralSkills {
    if (this.central === undefined) throw new Error("the skills of the organization are read before the run set them");

    return this.central;
  }
}
