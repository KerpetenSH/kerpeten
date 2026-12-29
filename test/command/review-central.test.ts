import { afterEach, describe, expect, test } from "bun:test";
import { ExitCode } from "@kerpetensh/harness-kit";
import { ConfigLoader } from "../../src/capability/config/ConfigLoader.ts";
import { skillText } from "../capability/skills/skills-utils.ts";
import { savedFindings } from "../test-utils.ts";
import { backend, CONFIG, cleanUp, finding, REVIEW, reported, review, TOKEN } from "./command-utils.ts";

const SKILL_ID = "7b0c8c5e-6f0c-4d0e-9a53-0c1f2f3f4a5b";

const BODY = "Every error names the file.\n";

const MODELS = {
  reviewer: { provider: "anthropic", model: "central-reviewer" },
  judge: { provider: "anthropic", model: "central-judge" },
};

const SKILL = {
  id: SKILL_ID,
  name: "errors",
  description: "How the organization writes errors.",
  content_hash: "c".repeat(64),
  body_size: Buffer.byteLength(BODY),
  files: [{ path: "ref/list.md", size: 5, content_hash: "d".repeat(64) }],
};

afterEach(cleanUp);

function bundle(overrides: Readonly<Record<string, unknown>> = {}) {
  return { config: {}, enforcement_mode: "allow_repo_override", locked_paths: [], skills: [], ...overrides };
}

function set(overrides: Readonly<Record<string, unknown>>, gives: Readonly<Record<string, unknown>> = {}) {
  const made = backend(201, undefined, { "/v1/review-bundle": bundle(overrides), ...gives });

  return { ...made, env: { KERPETEN_BACKEND_URL: made.url, KERPETEN_BACKEND_TOKEN: TOKEN } };
}

function configOf(out: string) {
  return JSON.parse(out).config;
}

const DRY = [...REVIEW, "--dry-run", "--json"];

describe("the settings of the organization", () => {
  test("are asked for the project of the merge request and stand under those of the repository", async () => {
    const { env, asked } = set({ config: { models: MODELS, ignore: ["src/**"] } });
    const result = await review(DRY, env, undefined, { ".kerpeten.yml": `${CONFIG}ignore: []\n` });

    expect(result.code).toBe(ExitCode.OK);
    expect(result.models).toEqual(["some-reviewer", "some-judge"]);

    expect(asked.map(({ path, body }) => ({ path, body: JSON.parse(body) }))).toEqual([
      {
        path: "/v1/review-bundle",
        body: { platform_kind: "github", platform_host: "github.com", external_project_id: "4242" },
      },
    ]);

    expect(configOf(result.out)).toMatchObject({
      from: "base",
      organization: { mode: "allow_repo_override", ignored: [] },
    });
  });

  test("that are locked hold, and the review says which settings of the repository it left out", async () => {
    const { env } = set({ config: { models: MODELS }, locked_paths: ["models.judge"] });
    const result = await review(DRY, env);

    expect(result.models).toEqual(["some-reviewer", "central-judge"]);
    expect(configOf(result.out).organization.ignored).toEqual(["models.judge"]);
    expect(result.err).toContain("settings locked by the organization");
  });

  test("are the only ones with backend_only", async () => {
    const { env } = set({ config: { models: MODELS }, enforcement_mode: "backend_only" });
    const result = await review(DRY, env);

    expect(result.models).toEqual(["central-reviewer", "central-judge"]);
    expect(configOf(result.out)).toMatchObject({ from: "organization", organization: { mode: "backend_only" } });

    const broken = await review(DRY, env, undefined, { ".kerpeten.yml": "models: [\n" });

    expect(broken.models).toEqual(["central-reviewer", "central-judge"]);
  });

  test("that need the repository's file to be complete take that of the change when the base commit has none", async () => {
    const { env } = set({ config: { ignore: ["dist/**"] } });
    const result = await review(DRY, env, undefined, { ".kerpeten.yml": undefined }, { ".kerpeten.yml": CONFIG });

    expect(result.models).toEqual(["some-reviewer", "some-judge"]);
    expect(configOf(result.out).from).toBe("change");
  });

  test("that do not go with a usable file of the base commit stop the review, and the change does not count", async () => {
    const { env } = set({ config: { thresholds: { summary: 90 } }, locked_paths: ["thresholds.summary"] });
    const base = `${CONFIG}thresholds: { inline: 80 }\n`;

    const result = await review(
      DRY,
      env,
      undefined,
      { ".kerpeten.yml": base },
      { ".kerpeten.yml": `${CONFIG}thresholds: { inline: 95 }\n` },
    );

    expect(result.code).toBe(ExitCode.USAGE);
    expect(result.models).toEqual([]);
  });

  test("name the errors of both files when neither the base commit nor the change has one that can be used", async () => {
    const { env } = set({});
    const files = [{ ".kerpeten.yml": "ignore: 1\n" }, { ".kerpeten.yml": "ignore: 2\n" }] as const;
    const result = await review(DRY, env, undefined, ...files);

    expect(result.code).toBe(ExitCode.USAGE);
    expect(result.err).toContain("with .kerpeten.yml of the change: ");
    expect(result.err).toContain(`with .kerpeten.yml at ${result.base}: `);

    const large = { ".kerpeten.yml": `${CONFIG}#${"x".repeat(ConfigLoader.MAX_CONFIG_BYTES)}\n` };
    const unread = await review(DRY, env, undefined, { ".kerpeten.yml": undefined }, large);

    expect(unread.code).toBe(ExitCode.USAGE);
    expect(unread.err).toContain("larger than");
  });

  test("are enough for a repository without a file of its own", async () => {
    const { env } = set({ config: { models: MODELS } });
    const result = await review(DRY, env, undefined, { ".kerpeten.yml": undefined });

    expect(result.code).toBe(ExitCode.OK);
    expect(result.models).toEqual(["central-reviewer", "central-judge"]);
    expect(configOf(result.out).from).toBe("organization");
  });

  test("that make no usable configuration stop the review before a model is called", async () => {
    const { env } = set({ config: { ignore: "src" }, enforcement_mode: "backend_only" });
    const result = await review(DRY, env);

    expect(result.code).toBe(ExitCode.USAGE);
    expect(result.models).toEqual([]);
    expect(result.err).toContain("the backend lets only the settings of the organization count");
  });

  test("that cannot be read stop the review before a model is called", async () => {
    const { env, url } = set({ enforcement_mode: "something" });
    const result = await review(REVIEW, env);

    expect(result.code).toBe(ExitCode.FAILED);
    expect(result.models).toEqual([]);
    expect(reported(result.err)).toEqual([expect.stringContaining(`the backend at ${url} cannot be used`)]);
  });
});

describe("the review rules of the organization", () => {
  const RULES = "Never pass a query built from text.\n";

  const REPO = { "REVIEW.md": "Look at the names.\n" };

  test("reach the reviewer before those of the repository", async () => {
    const { env } = set({ review_md: RULES });
    const [prompt = ""] = (await review(DRY, env, undefined, REPO)).reviewerPrompts;

    expect(prompt).toContain(
      "Project review instructions org:REVIEW.md (set by the organization for all its projects; it counts as a base REVIEW.md",
    );

    expect(prompt.indexOf("Never pass a query")).toBeLessThan(prompt.indexOf("Look at the names."));

    const [agents = ""] = (await review(DRY, env, undefined, { "AGENTS.md": "Use tabs.\n" })).reviewerPrompts;

    expect(agents).toContain("Never pass a query");
    expect(agents).toContain("Use tabs.");
  });

  test("are the only ones with backend_only, also when the organization has none", async () => {
    const only = set({ config: { models: MODELS }, enforcement_mode: "backend_only", review_md: RULES });
    const [prompt = ""] = (await review(DRY, only.env, undefined, REPO)).reviewerPrompts;

    expect(prompt).toContain("Never pass a query");
    expect(prompt).not.toContain("Look at the names.");

    const none = set({ config: { models: MODELS }, enforcement_mode: "backend_only" });

    expect((await review(DRY, none.env, undefined, REPO)).reviewerPrompts[0]).not.toContain("Look at the names.");
  });
});

describe("the skills of the organization", () => {
  const FOLDER = ".kerpeten/skills";

  const readSkill = (skill: string, file?: string) => ({
    toolCalls: [{ name: "read_skill", input: { skill, ...(file === undefined ? {} : { file }) } }],
  });

  test("are listed beside those of the repository, and a text is read from the backend when it is asked for", async () => {
    const { env, asked } = set(
      { skills: [SKILL] },
      {
        [`/v1/skills/${SKILL_ID}`]: { body: BODY, content_hash: SKILL.content_hash },
        [`/v1/skills/${SKILL_ID}/files/ref/list.md`]: { content: "one\n2" },
      },
    );

    const script = [
      readSkill("org:errors"),
      readSkill("org:errors", "ref/list.md"),
      readSkill("repo:names"),
      ...savedFindings([finding]),
    ];

    const result = await review(DRY, env, script, {
      [`${FOLDER}/names/SKILL.md`]: skillText("names", "How things are named.", "Short names.\n"),
    });

    expect(result.reviewerPrompts[0]).toContain("org:errors: How the organization writes errors.");
    expect(result.reviewerPrompts[0]).toContain("repo:names: How things are named.");
    expect(result.reviewerPrompts[1]).toContain("Every error names the file.");
    expect(result.reviewerPrompts[2]).toContain("one");
    expect(result.reviewerPrompts[3]).toContain("Short names.");

    expect(asked.map(({ path }) => path).slice(1)).toEqual([
      `/v1/skills/${SKILL_ID}`,
      `/v1/skills/${SKILL_ID}/files/ref/list.md`,
    ]);

    expect(JSON.parse(result.out).skills.map((skill: { id: string; read: boolean }) => [skill.id, skill.read])).toEqual(
      expect.arrayContaining([
        ["org:errors", true],
        ["repo:names", true],
      ]),
    );
  });

  test("stand for a skill of the repository with the same name, and the review says that it was left out", async () => {
    const { env } = set({ skills: [SKILL] });

    const result = await review(DRY, env, undefined, {
      [`${FOLDER}/errors/SKILL.md`]: skillText("errors", "The repository's own."),
    });

    expect(result.reviewerPrompts[0]).not.toContain("repo:errors");

    expect(JSON.parse(result.out).skipped_skills).toEqual([
      { origin: "repo", path: "errors", reason: "the organization has a skill of this name" },
    ]);
  });

  test("stop the review when two of them have the same name", async () => {
    const { env } = set({ skills: [SKILL, { ...SKILL, id: "7b0c8c5e-6f0c-4d0e-9a53-0c1f2f3f4a5c" }] });
    const result = await review(DRY, env);

    expect(result.code).toBe(ExitCode.FAILED);
    expect(result.models).toEqual([]);
    expect(result.err).toContain("two skills have the same name");
  });

  test("changed in the backend during the review are not read", async () => {
    const { env } = set(
      { skills: [SKILL] },
      { [`/v1/skills/${SKILL_ID}`]: { body: BODY, content_hash: "e".repeat(64) } },
    );

    const result = await review(DRY, env, [readSkill("org:errors"), ...savedFindings([finding])]);

    expect(result.code).toBe(ExitCode.OK);
    expect(result.reviewerPrompts[1]).toContain("the skill was changed in the backend during the review");
    expect(result.reviewerPrompts[1]).not.toContain("Every error names the file.");
  });
});
