import type { SkillEntry, SkillFile, SkillListing, SkillSource } from "@kerpetensh/harness-kit";
import { errorMessage } from "../../text/text-utils.ts";
import { withoutToken } from "./mcp-utils.ts";

/** The skill source of an MCP server whose listing, failures and files never hold the server's token, even when it echoes it. */
export class RedactedSkillSource implements SkillSource {
  public readonly origin: string;

  private readonly source: SkillSource;

  private readonly token: string | undefined;

  public constructor(source: SkillSource, token: string | undefined) {
    this.origin = source.origin;
    this.source = source;
    this.token = token;
  }

  public async list(): Promise<SkillListing> {
    let listing: SkillListing;

    try {
      listing = await this.source.list();
    } catch (error) {
      throw new Error(withoutToken(errorMessage(error), this.token));
    }

    return {
      skills: listing.skills.map((skill) => ({
        ...skill,
        name: withoutToken(skill.name, this.token),
        description: withoutToken(skill.description, this.token),
      })),
      skipped: listing.skipped.map((skipped) => ({
        ...skipped,
        path: withoutToken(skipped.path, this.token),
        reason: withoutToken(skipped.reason, this.token),
      })),
    };
  }

  public async read(skill: SkillEntry, file: SkillFile): Promise<Uint8Array> {
    let bytes: Uint8Array;

    try {
      bytes = await this.source.read(skill, file);
    } catch (error) {
      throw new Error(withoutToken(errorMessage(error), this.token));
    }

    if (this.token !== undefined && Buffer.from(bytes).includes(this.token)) {
      throw new Error(
        `the file ${file.path} of the skill ${skill.path} holds the token of the MCP server ${this.origin}`,
      );
    }

    return bytes;
  }
}
