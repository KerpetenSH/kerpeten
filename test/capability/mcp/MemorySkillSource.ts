import type { SkillEntry, SkillFile, SkillListing, SkillSource } from "@kerpetensh/harness-kit";
import { skillText } from "../skills/skills-utils.ts";

/** A skill source of one skill, `<origin>:guide`, held in memory as the skill source of an MCP server would give it. */
export class MemorySkillSource implements SkillSource {
  public static readonly BODY = "Served by the MCP server, not by the repository.";

  public readonly origin: string;

  private readonly manifest = new TextEncoder().encode(
    skillText("guide", "A guide of a server.", `${MemorySkillSource.BODY}\n`),
  );

  public constructor(origin: string) {
    this.origin = origin;
  }

  public list(): Promise<SkillListing> {
    const files = [{ path: "SKILL.md", size: this.manifest.byteLength }];

    return Promise.resolve({
      skills: [{ path: "guide", name: "guide", description: "A guide of a server.", files }],
      skipped: [],
    });
  }

  public read(_skill: SkillEntry, _file: SkillFile): Promise<Uint8Array> {
    return Promise.resolve(this.manifest);
  }
}
