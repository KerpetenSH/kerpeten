import { afterEach, describe, expect, test } from "bun:test";
import type { Run } from "@kerpetensh/harness-kit";
import { Git } from "../../../../src/capability/git/Git.ts";
import { GitError } from "../../../../src/capability/git/GitError.ts";
import { GitTimeoutError } from "../../../../src/capability/git/GitTimeoutError.ts";
import { RepoSkillSource } from "../../../../src/capability/skills/RepoSkillSource.ts";
import { SkillStep } from "../../../../src/workflow/review/step/SkillStep.ts";
import { runStep } from "../../../app/app-utils.ts";
import type { TestRunOptions } from "../../../app/types/app.ts";
import { sh } from "../../../capability/git/git-utils.ts";
import { TreeFailingGit } from "../../../capability/git/TreeFailingGit.ts";
import { FailingSkillSource } from "../../../capability/skills/FailingSkillSource.ts";
import { skillRepo, skillText } from "../../../capability/skills/skills-utils.ts";
import { capturingLogger } from "../../../harnesses/harnesses-utils.ts";
import { cleanDirs, config, dirs, reviewComponent, scoped } from "../review-utils.ts";

const FOLDER = ".kerpeten/skills";

afterEach(cleanDirs);

/**
 * Runs the skill flow step for a review of the branch of a repository that holds `base` on `main` and `change` on top
 * of it, with `extra` added to the default configuration, and gives what the flow step added and its log lines from
 * the level `info` up.
 */
async function skills(
  base: Record<string, string | Uint8Array>,
  change: Record<string, string | Uint8Array> = {},
  extra = "",
  options: TestRunOptions = {},
) {
  const made = skillRepo(base, change);

  dirs.push(made.dir);

  const state = await scoped(made.dir);
  const captured = capturingLogger();

  const added = await runStep(
    await reviewComponent(SkillStep),
    { ...state, config: config(extra), log: captured.log },
    options,
  );

  const lines = captured.lines
    .filter((line) => line.level !== "debug")
    .map((line) => [line.level, line.message, line.fields]);

  return { ...made, added, lines };
}

describe("skill flow step", () => {
  test("lists the skills of the target commit, adds nothing to the state and logs how many there are", async () => {
    const result = await skills({
      [`${FOLDER}/x/SKILL.md`]: skillText("x", "A skill."),
      [`${FOLDER}/y/SKILL.md`]: skillText("y", "Another skill."),
    });

    expect(result.added).toEqual({});
    expect(result.lines).toEqual([["info", "skills listed", { skills: 2, base: result.target }]]);
  });

  test("a repository without skills lists none and warns of nothing", async () => {
    const result = await skills({});

    expect(result.lines).toEqual([["info", "skills listed", { skills: 0, base: result.target }]]);
  });

  test("a skill that cannot be used is logged as a warning with its reason, and the others are listed", async () => {
    const result = await skills({
      [`${FOLDER}/x/SKILL.md`]: skillText("x", "A skill."),
      [`${FOLDER}/plain/SKILL.md`]: "# No frontmatter\n",
    });

    expect(result.lines).toEqual([
      ["info", "skills listed", { skills: 1, base: result.target }],
      [
        "warn",
        "skill not listed",
        {
          origin: "repo",
          skill: "plain",
          reason: `${FOLDER}/plain/SKILL.md: the file does not start with a frontmatter block between --- lines`,
        },
      ],
    ]);
  });

  test("a change that adds, edits or removes a skill file is warned of, because its skills are not in force", async () => {
    const x = { [`${FOLDER}/x/SKILL.md`]: skillText("x", "A skill.") };
    const added = await skills({}, { [`${FOLDER}/y/SKILL.md`]: skillText("y", "Only the change has it.") });

    expect(added.lines).toEqual([
      ["info", "skills listed", { skills: 0, base: added.target }],
      ["warn", "skills of the change are not in force", { folder: FOLDER, base: added.target }],
    ]);

    const edited = await skills(x, { [`${FOLDER}/x/SKILL.md`]: skillText("x", "As the change has it.") });

    expect(edited.lines).toEqual([
      ["info", "skills listed", { skills: 1, base: edited.target }],
      ["warn", "skills of the change are not in force", { folder: FOLDER, base: edited.target }],
    ]);

    const extended = await skills(x, { [`${FOLDER}/x/ref/more.md`]: "one more file\n" });

    expect(extended.lines.map(([level, message]) => [level, message])).toEqual([
      ["info", "skills listed"],
      ["warn", "skills of the change are not in force"],
    ]);

    const made = skillRepo(x);

    dirs.push(made.dir);
    sh(made.dir, ["rm", "-q", "-r", FOLDER]);
    sh(made.dir, ["commit", "-q", "-m", "remove the skills"]);

    const captured = capturingLogger();

    await runStep(await reviewComponent(SkillStep), { ...(await scoped(made.dir)), log: captured.log });

    expect(captured.lines.map((line) => [line.level, line.message, line.fields])).toEqual([
      ["info", "skills listed", { skills: 1, base: made.target }],
      ["warn", "skills of the change are not in force", { folder: FOLDER, base: made.target }],
    ]);
  });

  test("takes the folders of skills.paths, warns for each folder the change touches, and lists none for an empty list", async () => {
    const base = {
      "docs/skills/a/SKILL.md": skillText("a", "From docs."),
      "team/skills/b/SKILL.md": skillText("b", "From the team."),
      [`${FOLDER}/x/SKILL.md`]: skillText("x", "In the default folder, which is not configured."),
    };

    const change = { "team/skills/b/SKILL.md": skillText("b", "As the change has it.") };
    const result = await skills(base, change, "skills: { paths: [docs/skills, team/skills] }\n");

    expect(result.lines).toEqual([
      ["info", "skills listed", { skills: 2, base: result.target }],
      ["warn", "skills of the change are not in force", { folder: "team/skills", base: result.target }],
    ]);

    const none = await skills(base, change, "skills: { paths: [] }\n");

    expect(none.lines).toEqual([["info", "skills listed", { skills: 0, base: none.target }]]);
  });

  test("a change that holds another configuration file is warned of, since the skill folders come from it", async () => {
    const base = {
      ".kerpeten.yml": "skills: { paths: [docs/skills] }\n",
      "docs/skills/a/SKILL.md": skillText("a", "A skill."),
    };

    const emptied = await skills(base, { ".kerpeten.yml": "skills: { paths: [] }\n" }, "skills: { paths: [] }\n");

    expect(emptied.lines).toEqual([
      ["info", "skills listed", { skills: 0, base: emptied.target }],
      [
        "warn",
        "skill folders come from the configuration of the change",
        { file: ".kerpeten.yml", base: emptied.target },
      ],
    ]);

    const added = await skills({}, { ".kerpeten.yml": "skills: { paths: [] }\n" });

    expect(added.lines.map((line) => line[1])).toEqual([
      "skills listed",
      "skill folders come from the configuration of the change",
    ]);

    const same = await skills(base, { "src/a.ts": "export const a = 2;\n" }, "skills: { paths: [docs/skills] }\n");

    expect(same.lines).toEqual([["info", "skills listed", { skills: 1, base: same.target }]]);
  });

  test("a source that cannot list is logged as a warning with its reason, and the review goes on without its skills", async () => {
    const result = await skills({ [`${FOLDER}/x/SKILL.md`]: skillText("x", "A skill.") }, {}, "", {
      give: (run) => run.give(RepoSkillSource, new FailingSkillSource()),
    });

    expect(result.added).toEqual({});

    expect(result.lines).toEqual([
      ["info", "skills listed", { skills: 0, base: result.target }],
      ["warn", "skill source not listed", { origin: "repo", reason: "the commit cannot be read" }],
    ]);
  });

  test("a git that cannot compare the folders is logged as a warning, and the review goes on with the skills it listed", async () => {
    const base = { [`${FOLDER}/x/SKILL.md`]: skillText("x", "A skill.") };

    for (const error of [
      new GitError(["ls-tree"], 128, "fatal: not a tree object\n"),
      new GitTimeoutError(["ls-tree"], 120_000),
    ]) {
      const result = await skills(base, {}, "", { give: (run) => run.give(Git, new TreeFailingGit(error)) });

      expect(result.added).toEqual({});

      expect(result.lines).toEqual([
        ["info", "skills listed", { skills: 1, base: result.target }],
        ["warn", "skill folders not compared", { base: result.target, reason: error.message }],
      ]);
    }
  });

  test("a git that fails and a source that cannot list are both logged, and the review still goes on", async () => {
    const error = new GitError(["ls-tree"], 128, "fatal: bad object\n");

    const result = await skills({}, {}, "", {
      give: (run) => {
        run.give(RepoSkillSource, new FailingSkillSource());
        run.give(Git, new TreeFailingGit(error));
      },
    });

    expect(result.lines).toEqual([
      ["info", "skills listed", { skills: 0, base: result.target }],
      ["warn", "skill source not listed", { origin: "repo", reason: "the commit cannot be read" }],
      ["warn", "skill folders not compared", { base: result.target, reason: error.message }],
    ]);
  });

  test("an error that is not one of git still ends the flow step", async () => {
    const give = (run: Run) => run.give(Git, new TreeFailingGit(new Error("a bug")));

    await expect(skills({}, {}, "", { give })).rejects.toThrow("a bug");
  });
});
