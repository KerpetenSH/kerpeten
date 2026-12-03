import { commit, sh, tempRepo, write } from "../git/git-utils.ts";

/** The text of a `SKILL.md` with the frontmatter `name` and `description` and the body `body`. */
export function skillText(name: string, description: string, body = "Follow the steps.\n"): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n${body}`;
}

/**
 * A repository whose branch `main` holds `base` and whose branch `feature`, which is checked out, holds `change` on
 * top of it. `target` is the commit of `main`, the one the change goes into.
 */
export function skillRepo(
  base: Record<string, string | Uint8Array>,
  change: Record<string, string | Uint8Array> = {},
): { dir: string; target: string; head: string } {
  const dir = tempRepo("kerpeten-skills-");

  write(dir, { "src/a.ts": "export const a = 1;\n", ...base });

  const target = commit(dir, "base");

  sh(dir, ["checkout", "-q", "-b", "feature"]);
  write(dir, { "src/a.ts": "export const a = 2;\n", ...change });

  return { dir, target, head: commit(dir, "change") };
}
