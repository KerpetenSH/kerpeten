import type { CentralSkill } from "../backend/types/backend.ts";

/** The `SKILL.md` of a skill the backend holds in parts: its name and description as frontmatter, then its text. */
export function skillManifest({ name, description }: CentralSkill, body: string): Uint8Array {
  const front = `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n\n`;

  return new TextEncoder().encode(`${front}${body}`);
}
