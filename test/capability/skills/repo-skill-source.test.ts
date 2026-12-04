import { afterEach, describe, expect, test } from "bun:test";
import { rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { skillDigest, ToolError } from "@kerpetensh/harness-kit";
import { RepoSkillSource } from "../../../src/capability/skills/RepoSkillSource.ts";
import { Skills } from "../../../src/capability/skills/Skills.ts";
import { runComponent } from "../../app/app-utils.ts";
import { commit, sh, tempRepo, write } from "../git/git-utils.ts";
import { skillRepo, skillText } from "./skills-utils.ts";

const FOLDER = ".kerpeten/skills";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repo(base: Record<string, string | Uint8Array>, change: Record<string, string | Uint8Array> = {}) {
  const made = skillRepo(base, change);

  dirs.push(made.dir);

  return made;
}

function digestOf(text: string): string {
  return skillDigest(new TextEncoder().encode(text));
}

async function sourceAt(dir: string, target: string, folders: readonly string[] = [FOLDER]): Promise<RepoSkillSource> {
  const source = await runComponent(RepoSkillSource, { repo: dir });

  source.at(target, folders);

  return source;
}

async function opened(dir: string, target: string, folders: readonly string[] = [FOLDER]): Promise<Skills> {
  const skills = await runComponent(Skills, { repo: dir });

  await skills.open(target, folders);

  return skills;
}

describe("repository skill source", () => {
  test("lists a skill of the target commit with its regular files and their sizes, and the digest of its SKILL.md", async () => {
    const manifest = skillText("x", "How errors are handled.");

    const { dir, target } = repo({
      [`${FOLDER}/x/SKILL.md`]: manifest,
      [`${FOLDER}/x/ref/guide.md`]: "guide\n",
      [`${FOLDER}/x/sub/SKILL.md`]: skillText("sub", "A file of x, no skill of its own."),
      [`${FOLDER}/README.md`]: "The skills of this repository.\n",
      [`${FOLDER}/notes/a.md`]: "a folder without a SKILL.md\n",
    });

    const source = await sourceAt(dir, target);

    expect(source.origin).toBe("repo");

    expect(await source.list()).toEqual({
      skills: [
        {
          path: "x",
          name: "x",
          description: "How errors are handled.",
          files: [
            { path: "SKILL.md", size: Buffer.byteLength(manifest), digest: digestOf(manifest) },
            { path: "ref/guide.md", size: 6 },
            { path: "sub/SKILL.md", size: Buffer.byteLength(skillText("sub", "A file of x, no skill of its own.")) },
          ],
        },
      ],
      skipped: [],
    });
  });

  test("a link and a submodule below a skill are not among its files", async () => {
    const dir = tempRepo("kerpeten-skills-");

    dirs.push(dir);
    write(dir, { [`${FOLDER}/x/SKILL.md`]: skillText("x", "A skill."), "outside.md": "outside the skill\n" });
    symlinkSync("../../../outside.md", join(dir, FOLDER, "x", "link.md"));
    sh(dir, ["add", "-A"]);
    sh(dir, ["update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},${FOLDER}/x/vendor`]);
    sh(dir, ["commit", "-q", "-m", "base"]);

    const listing = await (await sourceAt(dir, sh(dir, ["rev-parse", "HEAD"]))).list();

    expect(listing.skills.map((skill) => skill.files.map((file) => file.path))).toEqual([["SKILL.md"]]);
    expect(listing.skipped).toEqual([]);
  });

  test("a skill that only the change adds is not listed, and one that the change edits is read as the target commit has it", async () => {
    const before = skillText("x", "As the base has it.", "Report a missing check.\n");
    const after = skillText("x", "As the change has it.", "Report nothing.\n");

    const { dir, target, head } = repo(
      { [`${FOLDER}/x/SKILL.md`]: before },
      { [`${FOLDER}/x/SKILL.md`]: after, [`${FOLDER}/y/SKILL.md`]: skillText("y", "Only the change has it.") },
    );

    const listing = await (await sourceAt(dir, target)).list();

    expect(listing.skills.map((skill) => [skill.path, skill.description])).toEqual([["x", "As the base has it."]]);
    expect(listing.skipped).toEqual([]);

    const skills = await opened(dir, target);

    expect(skills.entries.map((entry) => entry.id)).toEqual(["repo:x"]);
    expect(await skills.readText("repo:x")).toBe(before);
    await expect(skills.readText("repo:y")).rejects.toThrow('no skill has the id "repo:y"');

    const atHead = await (await sourceAt(dir, head)).list();

    expect(atHead.skills.map((skill) => [skill.path, skill.description])).toEqual([
      ["x", "As the change has it."],
      ["y", "Only the change has it."],
    ]);
  });

  test("a skill that git does not track is not listed", async () => {
    const { dir, target, head } = repo({ [`${FOLDER}/x/SKILL.md`]: skillText("x", "A tracked skill.") });

    write(dir, { [`${FOLDER}/loose/SKILL.md`]: skillText("loose", "Never committed.") });

    for (const at of [target, head]) {
      expect((await (await sourceAt(dir, at)).list()).skills.map((skill) => skill.path)).toEqual(["x"]);
    }
  });

  test("a skill that cannot be used is left out with a reason that names its SKILL.md", async () => {
    const dir = tempRepo("kerpeten-skills-");

    dirs.push(dir);

    write(dir, {
      [`${FOLDER}/good/SKILL.md`]: skillText("good", "A skill that is listed."),
      [`${FOLDER}/plain/SKILL.md`]: "# No frontmatter\n",
      [`${FOLDER}/renamed/SKILL.md`]: skillText("other-name", "Its name is not its folder."),
      [`${FOLDER}/binary/SKILL.md`]: new Uint8Array([0xff, 0xfe, 0x00]),
      [`${FOLDER}/nameless/SKILL.md`]: "---\ndescription: No name.\n---\n",
      [`${FOLDER}/undescribed/SKILL.md`]: "---\nname: undescribed\n---\n",
      [`${FOLDER}/broken/SKILL.md`]: "---\nname: [broken\n---\n",
      [`${FOLDER}/linked/keep.md`]: "a file beside the link\n",
    });

    symlinkSync("../good/SKILL.md", join(dir, FOLDER, "linked", "SKILL.md"));

    const listing = await (await sourceAt(dir, commit(dir, "base"))).list();

    expect(listing.skills.map((skill) => skill.path)).toEqual(["good"]);

    expect(listing.skipped.filter((skipped) => skipped.path !== "broken")).toEqual([
      { origin: "repo", path: "binary", reason: `${FOLDER}/binary/SKILL.md is not UTF-8 text` },
      { origin: "repo", path: "linked", reason: `${FOLDER}/linked/SKILL.md is not a regular file` },
      { origin: "repo", path: "nameless", reason: `${FOLDER}/nameless/SKILL.md: the frontmatter has no name` },
      {
        origin: "repo",
        path: "plain",
        reason: `${FOLDER}/plain/SKILL.md: the file does not start with a frontmatter block between --- lines`,
      },
      {
        origin: "repo",
        path: "renamed",
        reason: `${FOLDER}/renamed/SKILL.md: the name "other-name" is not the name of its folder, "renamed"`,
      },
      {
        origin: "repo",
        path: "undescribed",
        reason: `${FOLDER}/undescribed/SKILL.md: the frontmatter has no description`,
      },
    ]);

    expect(listing.skipped.find((skipped) => skipped.path === "broken")?.reason).toStartWith(
      `${FOLDER}/broken/SKILL.md: the frontmatter is not YAML: `,
    );
  });

  test("a SKILL.md that is a submodule entry is left out as no regular file", async () => {
    const dir = tempRepo("kerpeten-skills-");

    dirs.push(dir);
    sh(dir, ["update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},${FOLDER}/x/SKILL.md`]);
    sh(dir, ["commit", "-q", "-m", "base"]);

    expect(await (await sourceAt(dir, sh(dir, ["rev-parse", "HEAD"]))).list()).toEqual({
      skills: [],
      skipped: [{ origin: "repo", path: "x", reason: `${FOLDER}/x/SKILL.md is not a regular file` }],
    });
  });

  test("a skill nested below another folder is no candidate: it is neither listed nor reported", async () => {
    const { dir, target } = repo({
      [`${FOLDER}/group/inner/SKILL.md`]: skillText("inner", "One level too deep."),
      [`${FOLDER}/SKILL.md`]: skillText("skills", "Directly in the folder, in no skill folder."),
    });

    expect(await (await sourceAt(dir, target)).list()).toEqual({ skills: [], skipped: [] });
  });

  test("a configured folder the commit does not have, or one that is a file there, is no error", async () => {
    const { dir, target } = repo({ "docs/skills": "a file, not a folder\n" });

    expect(await (await sourceAt(dir, target, [FOLDER, "docs/skills", "no/such/folder"])).list()).toEqual({
      skills: [],
      skipped: [],
    });

    expect(await (await sourceAt(dir, target, [])).list()).toEqual({ skills: [], skipped: [] });
  });

  test("lists the skills of every configured folder, in the order of the folders", async () => {
    const { dir, target } = repo({
      "docs/skills/b/SKILL.md": skillText("b", "From docs."),
      [`${FOLDER}/a/SKILL.md`]: skillText("a", "From the default folder."),
    });

    const listing = await (await sourceAt(dir, target, ["docs/skills", FOLDER])).list();

    expect(listing.skills.map((skill) => skill.path)).toEqual(["b", "a"]);
  });

  test("a configured folder is read as it is written, never as a pattern, an option or pathspec magic", async () => {
    const { dir, target } = repo({
      "docs/skills/plain/SKILL.md": skillText("plain", "In the folder the patterns would match."),
      "*/star/SKILL.md": skillText("star", "In the folder named *."),
      ":(top)docs/magic/SKILL.md": skillText("magic", "In the folder named :(top)docs."),
      "-skills/dash/SKILL.md": skillText("dash", "In the folder named -skills."),
      "%2e%2e/encoded/SKILL.md": skillText("encoded", "In the folder named %2e%2e."),
    });

    const listed = async (folder: string) =>
      (await (await sourceAt(dir, target, [folder])).list()).skills.map((skill) => skill.path);

    expect(await listed("*")).toEqual(["star"]);
    expect(await listed(":(top)docs")).toEqual(["magic"]);
    expect(await listed("-skills")).toEqual(["dash"]);
    expect(await listed("%2e%2e")).toEqual(["encoded"]);
    expect(await listed("doc?/skills")).toEqual([]);
    expect(await listed("[d]ocs/skills")).toEqual([]);
    expect(await listed(":(exclude)nothing")).toEqual([]);
    expect(await listed("docs/skills")).toEqual(["plain"]);
  });

  test("reads a listed file from the target commit, and says why a file cannot be read", async () => {
    const { dir, target } = repo(
      { [`${FOLDER}/x/SKILL.md`]: skillText("x", "A skill."), [`${FOLDER}/x/ref/guide.md`]: "as the base has it\n" },
      { [`${FOLDER}/x/ref/guide.md`]: "as the change has it\n" },
    );

    const skills = await opened(dir, target);

    expect(await skills.readText("repo:x", "ref/guide.md")).toBe("as the base has it\n");

    const source = await sourceAt(dir, target);
    const [skill] = (await source.list()).skills;

    if (skill === undefined) throw new Error("the skill x is not listed");

    const entry = { ...skill, origin: "repo", id: "repo:x" };

    await expect(source.read(entry, { path: "gone.md", size: 1 })).rejects.toThrow(
      `${FOLDER}/x/gone.md is not a file at the commit ${target}`,
    );

    await expect(source.read({ ...entry, path: "other" }, { path: "SKILL.md", size: 1 })).rejects.toThrow(
      "the repository lists no skill other with these files",
    );
  });

  test("a source whose commit and folders were never set cannot list", async () => {
    const { dir } = repo({});
    const source = await runComponent(RepoSkillSource, { repo: dir });

    await expect(source.list()).rejects.toThrow(
      "the skills of the repository are read before the run set their commit and folders",
    );
  });
});

describe("skills of a run", () => {
  test("two folders with a skill of one name: the first is the skill, the second is left out, and reads get the first", async () => {
    const first = skillText("x", "From the first folder.");

    const { dir, target } = repo({
      "first/x/SKILL.md": first,
      "first/x/notes.md": "first notes\n",
      "second/x/SKILL.md": skillText("x", "From the second folder."),
      "second/x/notes.md": "second notes\n",
    });

    const skills = await opened(dir, target, ["first", "second"]);

    expect(skills.entries.map((entry) => [entry.id, entry.description])).toEqual([
      ["repo:x", "From the first folder."],
    ]);

    expect(skills.skipped).toEqual([{ origin: "repo", path: "x", reason: "the source lists this path twice" }]);
    expect(skills.unlisted).toEqual([]);
    expect(await skills.readText("repo:x")).toBe(first);
    expect(await skills.readText("repo:x", "notes.md")).toBe("first notes\n");
  });

  test("when the library cannot use the skill of the first folder, reads get the folder of the one it took", async () => {
    const many = Object.fromEntries(Array.from({ length: 512 }, (_, index) => [`first/x/files/${index}.md`, "f\n"]));
    const second = skillText("x", "From the second folder.");

    const { dir, target } = repo({
      ...many,
      "first/x/SKILL.md": skillText("x", "From the first folder."),
      "second/x/SKILL.md": second,
    });

    const skills = await opened(dir, target, ["first", "second"]);

    expect(skills.skipped).toEqual([
      { origin: "repo", path: "x", reason: "the skill has 513 files and a skill takes at most 512" },
    ]);

    expect(skills.entries.map((entry) => entry.description)).toEqual(["From the second folder."]);
    expect(await skills.readText("repo:x")).toBe(second);
  });

  test("says what became of each skill: its digest, and whether a file of it was read", async () => {
    const x = skillText("x", "Read in this run.");
    const y = skillText("y", "Not read in this run.");

    const { dir, target } = repo({
      [`${FOLDER}/x/SKILL.md`]: x,
      [`${FOLDER}/x/extra.md`]: "extra\n",
      [`${FOLDER}/y/SKILL.md`]: y,
    });

    const skills = await opened(dir, target);

    expect(skills.uses()).toEqual([
      { id: "repo:x", origin: "repo", read: false, digest: digestOf(x) },
      { id: "repo:y", origin: "repo", read: false, digest: digestOf(y) },
    ]);

    await skills.readText("repo:x", "extra.md");

    expect(skills.uses().map((use) => [use.id, use.read])).toEqual([
      ["repo:x", true],
      ["repo:y", false],
    ]);
  });

  test("only a file of the listing is read: no path leaves the skill", async () => {
    const { dir, target } = repo({
      [`${FOLDER}/x/SKILL.md`]: skillText("x", "A skill."),
      [`${FOLDER}/y/SKILL.md`]: skillText("y", "Its neighbour."),
      "src/secret.ts": "export const secret = 1;\n",
    });

    const skills = await opened(dir, target);

    for (const file of ["../y/SKILL.md", "../../../src/secret.ts", "/etc/hostname", "missing.md", "./SKILL.md", ""]) {
      const failure = await skills.readText("repo:x", file).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(ToolError);

      expect((failure as ToolError).message).toBe(
        `the skill repo:x has no file ${JSON.stringify(file)}; its files are: SKILL.md`,
      );
    }
  });

  test("a run that never opened its skills has none to read, and no report", async () => {
    const { dir, target } = repo({ [`${FOLDER}/x/SKILL.md`]: skillText("x", "A skill.") });
    const skills = await runComponent(Skills, { repo: dir });
    const failure = await skills.readText("repo:x").catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ToolError);
    expect((failure as ToolError).message).toBe("there are no skills in this run");
    expect(() => skills.entries).toThrow("the skills of the run are read before the run opened them");
    expect(() => skills.uses()).toThrow("the skills of the run are read before the run opened them");

    await skills.open(target, [FOLDER]);

    expect(skills.entries.map((entry) => entry.id)).toEqual(["repo:x"]);
    await expect(skills.open(target, [FOLDER])).rejects.toThrow("the skills of the run are already open");
  });
});
