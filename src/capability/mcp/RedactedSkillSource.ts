import type { SkillEntry, SkillFile, SkillListing, SkillSource } from "@kerpetensh/harness-kit";
import { errorMessage } from "../../text/text-utils.ts";
import { withoutTokens } from "./mcp-utils.ts";

/** The skill source of an MCP server whose listing, failures and files never hold a token of the configured servers. */
export class RedactedSkillSource implements SkillSource {
  public readonly origin: string;

  private readonly source: SkillSource;

  private readonly tokens: readonly string[];

  public constructor(source: SkillSource, tokens: readonly string[]) {
    this.origin = source.origin;
    this.source = source;
    this.tokens = tokens;
  }

  public async list(): Promise<SkillListing> {
    let listing: SkillListing;

    try {
      listing = await this.source.list();
    } catch (error) {
      throw new Error(this.redacted(errorMessage(error)));
    }

    return {
      skills: listing.skills.map((skill) => ({
        ...skill,
        name: this.redacted(skill.name),
        description: this.redacted(skill.description),
      })),
      skipped: listing.skipped.map((skipped) => ({
        ...skipped,
        path: this.redacted(skipped.path),
        reason: this.redacted(skipped.reason),
      })),
    };
  }

  public async read(skill: SkillEntry, file: SkillFile): Promise<Uint8Array> {
    let bytes: Uint8Array;

    try {
      bytes = await this.source.read(skill, file);
    } catch (error) {
      throw new Error(this.redacted(errorMessage(error)));
    }

    if (this.tokens.some((token) => Buffer.from(bytes).includes(token))) {
      throw new Error(`the file ${file.path} of the skill ${skill.path} holds the token of an MCP server`);
    }

    return bytes;
  }

  private redacted(text: string): string {
    return withoutTokens(text, this.tokens);
  }
}
