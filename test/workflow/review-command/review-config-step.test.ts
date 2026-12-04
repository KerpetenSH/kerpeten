import { afterEach, describe, expect, test } from "bun:test";
import { rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { startKerpeten } from "../../../src/app/app-utils.ts";
import { KerpetenApp } from "../../../src/app/KerpetenApp.ts";
import { ConfigLoader } from "../../../src/capability/config/ConfigLoader.ts";
import { Git } from "../../../src/capability/git/Git.ts";
import { GitError } from "../../../src/capability/git/GitError.ts";
import { ReviewConfigStep } from "../../../src/workflow/review-command/step/ReviewConfigStep.ts";
import { runStep } from "../../app/app-utils.ts";
import type { TestRunOptions } from "../../app/types/app.ts";
import { BlobMissingGit } from "../../capability/git/BlobMissingGit.ts";
import { commit, tempRepo, write } from "../../capability/git/git-utils.ts";
import { TreeFailingGit } from "../../capability/git/TreeFailingGit.ts";
import { capturingLogger } from "../../harnesses/harnesses-utils.ts";

const CONFIG = `models:
  reviewer: { provider: anthropic, model: m-reviewer }
  judge: { provider: anthropic, model: m-judge }
`;

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * Runs the configuration step of a review whose base commit holds `base` as its `.kerpeten.yml`, or no such file
 * without it, and whose change holds `change`, and gives what it added and its log lines from the level `info` up.
 * `link` makes the file of the base commit a link to that path, and `options` are those of the run.
 */
async function chosen(
  base: string | Uint8Array | undefined,
  change: string,
  options: TestRunOptions = {},
  link?: string,
) {
  const dir = tempRepo("kerpeten-config-step-");

  dirs.push(dir);
  write(dir, { "src/a.ts": "export const a = 1;\n", ...(base === undefined ? {} : { ".kerpeten.yml": base }) });

  if (link !== undefined) symlinkSync(link, join(dir, ".kerpeten.yml"));

  const targetSha = commit(dir, "base");
  const captured = capturingLogger();

  const { app } = await startKerpeten(
    { io: { out: () => {}, err: () => {} }, env: { ANTHROPIC_API_KEY: "test-key" } },
    KerpetenApp.COMPONENTS,
  );

  const state = {
    dryRun: true,
    full: false,
    json: false,
    group: "read",
    log: captured.log,
    mr: undefined,
    ciMergeRequest: undefined,
    repo: dir,
    pathEnv: "",
    changeConfig: new ConfigLoader().parse(change),
    platform: undefined,
    target: { mergeRequest: undefined, targetSha, baseSha: targetSha },
  };

  const added = await runStep(await app.resolve(ReviewConfigStep), state, options);

  const lines = captured.lines
    .filter((line) => line.level !== "debug")
    .map((line) => [line.level, line.message, line.fields] as const);

  return { added, lines, targetSha, dir };
}

/** What `chosen` added, as a review that goes on. */
function goesOn(added: Awaited<ReturnType<typeof chosen>>["added"]) {
  if (!("config" in added)) throw new Error("the configuration step ended the review");

  return added;
}

describe("review configuration flow step", () => {
  test("takes the base commit's file and warns that the settings of the change are not in force", async () => {
    const { added, lines, targetSha } = await chosen(CONFIG, `${CONFIG}ignore: ["**"]\nskills: { paths: [] }\n`);
    const review = goesOn(added);

    expect(review.config.ignore).toEqual([]);
    expect(review.config.skills.paths).toEqual([".kerpeten/skills"]);
    expect(review.configSource).toEqual({ from: "base", targetSha, changed: true });

    expect(lines[0]).toEqual([
      "warn",
      "configuration of the change not in force",
      { file: ".kerpeten.yml", base: targetSha },
    ]);

    expect(lines[1]?.[1]).toBe("review started");
    expect(lines[1]?.[2]).toMatchObject({ config_from: "base", model: "m-reviewer" });
  });

  test("a change whose file sets the same, in other words, is no change and gets no warning", async () => {
    const { added, lines, targetSha } = await chosen(CONFIG, `# reviewed by Kerpeten\n${CONFIG}ignore: []\n`);

    expect(goesOn(added).configSource).toEqual({ from: "base", targetSha, changed: false });
    expect(lines.map((line) => line[1])).toEqual(["review started"]);
  });

  test("a change whose file does not parse is reviewed with the base commit's file, and that is a change", async () => {
    const { added, lines, targetSha } = await chosen(CONFIG, "models: [\n");

    expect(goesOn(added).configSource).toEqual({ from: "base", targetSha, changed: true });
    expect(lines[0]?.[1]).toBe("configuration of the change not in force");
  });

  test("a base commit without the file gives way to the file of the change, and the warning says why", async () => {
    const { added, lines, targetSha } = await chosen(undefined, `${CONFIG}ignore: ["docs/**"]\n`);
    const review = goesOn(added);
    const reason = `${targetSha}:.kerpeten.yml: not found`;

    expect(review.config.ignore).toEqual(["docs/**"]);
    expect(review.configSource).toEqual({ from: "change", targetSha, changed: true, reason });

    expect(lines[0]).toEqual([
      "warn",
      "configuration taken from the change",
      { file: ".kerpeten.yml", base: targetSha, reason },
    ]);

    expect(lines[1]?.[2]).toMatchObject({ config_from: "change" });
  });

  test("a base commit whose file is broken, not UTF-8 or too large gives way to the file of the change", async () => {
    const broken = await chosen("models: [\n", CONFIG);

    expect(goesOn(broken.added).configSource.reason).toStartWith(`${broken.targetSha}:.kerpeten.yml: not valid YAML`);

    const binary = await chosen(new Uint8Array([0x6d, 0xff, 0xfe, 0x0a]), CONFIG);

    expect(goesOn(binary.added).configSource.reason).toBe(`${binary.targetSha}:.kerpeten.yml: not UTF-8`);

    const large = await chosen(`${CONFIG}#${"x".repeat(ConfigLoader.MAX_CONFIG_BYTES)}\n`, CONFIG);

    expect(goesOn(large.added).configSource.reason).toBe(
      `${large.targetSha}:.kerpeten.yml: larger than ${ConfigLoader.MAX_CONFIG_BYTES} bytes`,
    );
  });

  test("a base commit whose file is a link gives way to the file of the change", async () => {
    const linked = await chosen(undefined, CONFIG, {}, "src/a.ts");

    expect(goesOn(linked.added).configSource.reason).toBe(`${linked.targetSha}:.kerpeten.yml: not a regular file`);
  });

  test("a git that cannot read the base commit stops the review, which does not take the file of the change for it", async () => {
    const error = new GitError(["ls-tree"], 128, "fatal: not a tree object\n");

    await expect(chosen(CONFIG, CONFIG, { give: (run) => run.give(Git, new TreeFailingGit(error)) })).rejects.toThrow(
      error.message,
    );

    await expect(chosen(CONFIG, CONFIG, { give: (run) => run.give(Git, new BlobMissingGit()) })).rejects.toThrow(
      /^git lists [0-9a-f]{40}:\.kerpeten\.yml but cannot read it; check the repository with `git fsck`, or fetch it again, and run again$/,
    );
  });
});
