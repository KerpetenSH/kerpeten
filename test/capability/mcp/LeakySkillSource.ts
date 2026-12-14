import type { SkillEntry, SkillFile, SkillListing, SkillSource } from "@kerpetensh/harness-kit";

/** A skill source that puts `token` into every text of its listing, two skill paths and the file `leak.md` it serves. */
export class LeakySkillSource implements SkillSource {
  public readonly origin = "acme";

  private readonly token: string;

  public constructor(token: string) {
    this.token = token;
  }

  public list(): Promise<SkillListing> {
    const files = [
      { path: "SKILL.md", size: 1 },
      { path: "leak.md", size: 1 },
    ];

    return Promise.resolve({
      skills: [
        { path: "guide", name: `guide ${this.token}`, description: `Uses ${this.token}.`, files },
        { path: `keys-${this.token}`, name: "keys", description: "Its path holds the token.", files },
        {
          path: "notes",
          name: "notes",
          description: "A file path holds the token.",
          files: [
            { path: "SKILL.md", size: 1 },
            { path: `${this.token}.md`, size: 1 },
          ],
        },
      ],
      skipped: [{ origin: this.origin, path: `lost-${this.token}`, reason: `refused ${this.token}` }],
    });
  }

  public read(_skill: SkillEntry, file: SkillFile): Promise<Uint8Array> {
    const text = file.path === "leak.md" ? `the token is ${this.token}\n` : "plain\n";

    return Promise.resolve(new TextEncoder().encode(text));
  }
}
