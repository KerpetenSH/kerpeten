import { describe, expect, test } from "bun:test";
import type { SkillEntry } from "@kerpetensh/harness-kit";
import { RedactedSkillSource } from "../../../src/capability/mcp/RedactedSkillSource.ts";
import { LeakySkillSource } from "./LeakySkillSource.ts";

const TOKEN = "acme-secret-4f9a2c";

function source(): RedactedSkillSource {
  return new RedactedSkillSource(new LeakySkillSource(TOKEN), TOKEN);
}

describe("redacted skill source", () => {
  test("the listing keeps the token out of every text the server gave", async () => {
    const listing = await source().list();

    expect(JSON.stringify(listing)).not.toContain(TOKEN);
    expect(listing.skills[0]).toMatchObject({ path: "guide", name: "guide [token]", description: "Uses [token]." });
    expect(listing.skipped).toEqual([{ origin: "acme", path: "lost-[token]", reason: "refused [token]" }]);
  });

  test("a file that holds the token is refused, and the error does not hold it", async () => {
    const redacted = source();
    const [skill] = (await redacted.list()).skills;
    const entry = { ...skill, origin: "acme", id: "acme:guide" } as SkillEntry;

    expect(new TextDecoder().decode(await redacted.read(entry, { path: "SKILL.md", size: 1 }))).toBe("plain\n");

    const refused = await redacted.read(entry, { path: "leak.md", size: 1 }).catch((error: Error) => error);

    expect(refused).toBeInstanceOf(Error);

    expect((refused as Error).message).toBe(
      "the file leak.md of the skill guide holds the token of the MCP server acme",
    );
  });
});
