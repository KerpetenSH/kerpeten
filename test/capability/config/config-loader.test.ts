import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigLoader } from "../../../src/capability/config/ConfigLoader.ts";
import { extraReviews } from "../../../src/capability/config/config-utils.ts";
import type { KerpetenConfig } from "../../../src/capability/config/types/config.ts";

const MODELS = `models:
  reviewer: { provider: anthropic, model: k3.1-pro, base_url: "https://api.kimi.com/coding/v1", api_key_env: KIMI_API_KEY }
  judge: { provider: openrouter, model: some/model }
`;

function ok(text: string): KerpetenConfig & { hash: string } {
  const result = new ConfigLoader().parse(text);

  if (!result.ok) throw new Error(result.errors.join("\n"));

  return { ...result.config, hash: result.hash };
}

function errors(text: string): string {
  const result = new ConfigLoader().parse(text);

  if (result.ok) throw new Error("expected the configuration to be refused");

  return result.errors.join("\n");
}

describe("config", () => {
  test("fills every default except the models", () => {
    const config = ok(MODELS);

    expect(config.models.reviewer).toEqual({
      provider: "anthropic",
      model: "k3.1-pro",
      base_url: "https://api.kimi.com/coding/v1",
      api_key_env: "KIMI_API_KEY",
    });

    expect(config.models.judge).toEqual({ provider: "openrouter", model: "some/model" });
    expect(config.backend).toBeUndefined();

    expect(config.scoring).toEqual({
      impact: {
        security_vuln: 100,
        data_loss: 100,
        broken_core: 90,
        broken: 75,
        security_hardening: 45,
        degraded: 45,
        cosmetic: 15,
      },
      trigger_penalty: { unusual: 20, extreme: 50, unknown: 5 },
      origin_penalty: { worsened: 10, pre_existing: 20 },
      hard_fix_penalty: 10,
      convention: 45,
      unverified_multiplier: 0.5,
    });

    expect(config.thresholds).toEqual({ inline: 60, summary: 30 });

    expect(config.limits).toEqual({
      max_inline_comments: 10,
      max_summary_comments: 10,
      max_duration_minutes: 60,
      max_reviewer_parallel: 4,
      max_judge_parallel: 1,
      max_judge_duration_minutes: 60,
    });

    expect(config.ignore).toEqual([]);
    expect(config.include).toEqual([]);
    expect(config.skills).toEqual({ paths: [".kerpeten/skills"] });
    expect(config.comment_language).toBe("en");
    expect(config.openrouter).toEqual({ zdr: true });
    expect(config.platform).toBeUndefined();
  });

  test("accepts normal or heavy as models.reviewer.profile and refuses it elsewhere or with another value", () => {
    const normal = ok(
      `models:\n  reviewer: { provider: openai, model: glm-5.4, profile: normal }\n  judge: { provider: anthropic, model: m }\n`,
    );

    const heavy = ok(
      `models:\n  reviewer: { provider: anthropic, model: m, profile: heavy }\n  judge: { provider: anthropic, model: m }\n`,
    );

    expect(normal.models.reviewer.profile).toBe("normal");
    expect(heavy.models.reviewer.profile).toBe("heavy");
    expect(ok(MODELS).models.reviewer.profile).toBeUndefined();

    expect(
      errors(
        `models:\n  reviewer: { provider: openai, model: m, profile: fast }\n  judge: { provider: anthropic, model: m }\n`,
      ),
    ).toContain("/models/reviewer/profile");

    expect(
      errors(
        `models:\n  reviewer: { provider: openai, model: m }\n  judge: { provider: anthropic, model: m, profile: heavy }\n`,
      ),
    ).toContain("/models/judge");

    expect(
      errors(
        `models:\n  reviewer: { provider: openai, model: m }\n  judge: { provider: anthropic, model: m }\n  guide: { provider: openai, model: m, profile: heavy }\n`,
      ),
    ).toContain("/models/guide");
  });

  test("takes github or gitlab as the platform and refuses any other", () => {
    expect(ok(`${MODELS}platform: github\n`).platform).toBe("github");
    expect(ok(`${MODELS}platform: gitlab\n`).platform).toBe("gitlab");

    for (const platform of ["bitbucket", "GitLab", "gitlab.com", '""', "[gitlab]"]) {
      expect(new ConfigLoader().parse(`${MODELS}platform: ${platform}\n`)).not.toHaveProperty("platform");

      expect(errors(`${MODELS}platform: ${platform}\n`)).toContain("/platform");
    }
  });

  test("a file that is refused for another key still gives its platform key, and none when that key is the wrong one", () => {
    const loader = new ConfigLoader();

    expect(loader.parse("platform: gitlab\nmodels: {}\n")).toMatchObject({ ok: false, platform: "gitlab" });
    expect(loader.parse(`${MODELS}platform: github\nnope: 1\n`)).toMatchObject({ ok: false, platform: "github" });

    expect(
      loader.parse(`${MODELS}platform: gitlab\nbackend: { url: "http://user:secret@example.com" }\n`),
    ).toMatchObject({ ok: false, platform: "gitlab" });

    expect(loader.parse("models: {}\n")).not.toHaveProperty("platform");
    expect(loader.parse("platform: [gitlab]\nmodels: {}\n")).not.toHaveProperty("platform");
    expect(loader.parse("platform: gitlab\nmodels: [\n")).not.toHaveProperty("platform");
  });

  test("keeps partially given sections and fills the rest", () => {
    const config = ok(
      `${MODELS}scoring:\n  impact: { broken: 70 }\n  trigger_penalty: { unknown: 8 }\nlimits: { max_tool_calls: 5 }\nignore: ["vendor/**"]\ninclude: ["**/bun.lock", "docs/*.md"]\n`,
    );

    expect(config.scoring.impact).toEqual({
      security_vuln: 100,
      data_loss: 100,
      broken_core: 90,
      broken: 70,
      security_hardening: 45,
      degraded: 45,
      cosmetic: 15,
    });

    expect(config.scoring.trigger_penalty).toEqual({ unusual: 20, extreme: 50, unknown: 8 });
    expect(config.scoring.origin_penalty).toEqual({ worsened: 10, pre_existing: 20 });
    expect(config.scoring.hard_fix_penalty).toBe(10);
    expect(config.limits.max_tool_calls).toBe(5);
    expect(config.limits.max_judge_tool_calls).toBeUndefined();
    expect(config.ignore).toEqual(["vendor/**"]);
    expect(config.include).toEqual(["**/bun.lock", "docs/*.md"]);
  });

  test("takes the folders of skills.paths as written, an empty list too, and the default when paths is left out", () => {
    const custom = ok(`${MODELS}skills:\n  paths: [docs/skills, ".agents/skills", "a b/c:d"]\n`);

    expect(custom.skills).toEqual({ paths: ["docs/skills", ".agents/skills", "a b/c:d"] });
    expect(ok(`${MODELS}skills: { paths: [] }\n`).skills).toEqual({ paths: [] });
    expect(ok(`${MODELS}skills: {}\n`).skills).toEqual({ paths: [".kerpeten/skills"] });

    const ten = Array.from({ length: 10 }, (_, index) => `"skills-${index}"`).join(", ");

    expect(ok(`${MODELS}skills: { paths: [${ten}] }\n`).skills.paths.length).toBe(10);
    expect(ok(`${MODELS}skills: { paths: ["${"s".repeat(512)}"] }\n`).skills.paths[0]?.length).toBe(512);

    const literal = [
      "%2e%2e/x",
      ":(top)docs",
      "*",
      "-skills",
      "--",
      "...a/b..c",
      ".github/skills",
      ".gitignore",
      "café/skills",
    ];

    expect(ok(`${MODELS}skills: { paths: ${JSON.stringify(literal)} }\n`).skills.paths).toEqual(literal);
  });

  test("takes the judge limits apart from the reviewer limits", () => {
    const config = ok(`${MODELS}limits: { max_judge_parallel: 1, max_judge_duration_minutes: 3 }\n`);

    expect(config.limits).toMatchObject({
      max_judge_parallel: 1,
      max_judge_duration_minutes: 3,
      max_duration_minutes: 60,
    });

    expect(ok(`${MODELS}limits: { max_judge_parallel: 16 }\n`).limits.max_judge_parallel).toBe(16);
  });

  test("the guide is off and has no model of its own unless the file says so", () => {
    expect(ok(MODELS).guide).toEqual({ enabled: false });
    expect(ok(MODELS).models.guide).toBeUndefined();

    const config = ok(
      `${MODELS.replace("models:\n", "models:\n  guide: { provider: chatgpt, model: gpt-6.2-sol }\n")}guide: { enabled: true }\n`,
    );

    expect(config.guide).toEqual({ enabled: true });
    expect(config.models.guide).toEqual({ provider: "chatgpt", model: "gpt-6.2-sol" });
    expect(errors(`${MODELS}guide: { enabled: yes please }\n`)).toContain("/guide/enabled");
    expect(errors(`${MODELS}guide: { enabled: true, depth: 2 }\n`)).toContain("depth");
  });

  test("has no default model: a missing models section or role is refused", () => {
    expect(errors("comment_language: en\n")).toContain('missing required key "models"');
    expect(errors("models:\n  reviewer: { provider: openai, model: m }\n")).toContain('missing required key "judge"');

    expect(errors("models:\n  reviewer: { provider: openai }\n  judge: { provider: openai, model: m }\n")).toContain(
      'missing required key "model"',
    );

    expect(errors("models:\n  reviewer: { model: m }\n  judge: { provider: openai, model: m }\n")).toContain(
      '/models/reviewer: missing required key "provider"',
    );

    expect(errors("")).toContain("must be a mapping");
  });

  const guideModel = (base: string) =>
    `${MODELS.replace("models:\n", `models:\n  guide: { provider: anthropic, model: g, base_url: "${base}", api_key_env: KIMI_API_KEY }\n`)}guide: { enabled: true }\n`;

  const refused: [string, string, string][] = [
    [
      "a plain http guide base_url on another host",
      guideModel("http://192.168.1.20:8080/v1"),
      "/models/guide/base_url: must be an https URL; plain http is allowed only for localhost, 127.0.0.1, [::1]",
    ],
    ["a guide base_url with credentials", guideModel("https://u:p@api.kimi.com/coding/v1"), "/models/guide/base_url"],
    ["an ftp guide base_url", guideModel("ftp://api.kimi.com/coding/v1"), "/models/guide/base_url"],
    ["an unknown top-level key", `${MODELS}modles: {}\n`, 'unknown key "modles"'],
    ["a permissions key", `${MODELS}permissions: { "repo:read": true }\n`, 'unknown key "permissions"'],
    [
      "an unknown model key",
      MODELS.replace("model: some/model", "model: some/model, temperature: 0"),
      'unknown key "temperature"',
    ],
    ["a model name YAML reads as a number", MODELS.replace("model: some/model", "model: 3.1"), "/models/judge/model"],
    ["an unknown provider", MODELS.replace("provider: openrouter", "provider: gemini"), "/models/judge/provider"],
    ["a model name with spaces", MODELS.replace("model: some/model", 'model: "a b"'), "/models/judge/model"],
    ["an ftp base_url", MODELS.replace("https://api.kimi.com", "ftp://api.kimi.com"), "/models/reviewer/base_url"],
    [
      "a plain http base_url",
      MODELS.replace("https://api.kimi.com", "http://api.kimi.com"),
      "/models/reviewer/base_url",
    ],
    [
      "a plain http judge base_url on another host",
      MODELS.replace("provider: openrouter", 'provider: openrouter, base_url: "http://192.168.1.20:8080/v1"'),
      "/models/judge/base_url: must be an https URL; plain http is allowed only for localhost, 127.0.0.1, [::1]",
    ],
    [
      "a plain http base_url on a host that only starts with localhost",
      MODELS.replace("https://api.kimi.com", "http://localhost.example.com"),
      "/models/reviewer/base_url: must be an https URL",
    ],
    [
      "a base_url with credentials",
      MODELS.replace("https://api.kimi.com", "https://u:p@api.kimi.com"),
      "/models/reviewer/base_url",
    ],
    ["a lower-case api_key_env", MODELS.replace("KIMI_API_KEY", "kimi_key"), "/models/reviewer/api_key_env"],
    [
      "the backend token as api_key_env",
      MODELS.replace("KIMI_API_KEY", "KERPETEN_BACKEND_TOKEN"),
      "/models/reviewer/api_key_env",
    ],
    ["a CI token as api_key_env", MODELS.replace("KIMI_API_KEY", "CI_JOB_TOKEN"), "/models/reviewer/api_key_env"],
    ["the GitHub token as api_key_env", MODELS.replace("KIMI_API_KEY", "GITHUB_TOKEN"), "/models/reviewer/api_key_env"],
    ...[
      "ACTIONS_RUNTIME_TOKEN",
      "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
      "AWS_SECRET_ACCESS_KEY",
      "NPM_TOKEN",
      "_API_KEY",
    ].map((name): [string, string, string] => [
      `${name} as api_key_env`,
      MODELS.replace("KIMI_API_KEY", name),
      "/models/reviewer/api_key_env",
    ]),
    ...["CI_API_KEY", "GITHUB_API_KEY", "KERPETEN_API_KEY"].map((name): [string, string, string] => [
      `${name}, a platform or backend name, as api_key_env`,
      MODELS.replace("KIMI_API_KEY", name),
      "/models/reviewer/api_key_env",
    ]),
    [
      "zero output tokens",
      MODELS.replace("model: some/model", "model: some/model, max_output_tokens: 0"),
      "/models/judge/max_output_tokens",
    ],
    [
      "fractional output tokens",
      MODELS.replace("model: some/model", "model: some/model, max_output_tokens: 1.5"),
      "/models/judge/max_output_tokens",
    ],
    [
      "output tokens written with an underscore",
      MODELS.replace("model: some/model", "model: some/model, max_output_tokens: 16_000"),
      "/models/judge/max_output_tokens",
    ],
    [
      "a context window under 16000 tokens",
      MODELS.replace("model: some/model", "model: some/model, context_window: 15999"),
      "/models/judge/context_window",
    ],
    [
      "a fractional context window",
      MODELS.replace("model: some/model", "model: some/model, context_window: 200000.5"),
      "/models/judge/context_window",
    ],
    ["a quoted number", `${MODELS}thresholds: { inline: "60" }\n`, "/thresholds/inline"],
    ["a score above 100", `${MODELS}scoring: { impact: { broken: 101 } }\n`, "/scoring/impact/broken"],
    [
      "an impact that is not one",
      `${MODELS}scoring: { impact: { wrong_result: 75 } }\n`,
      '/scoring/impact: unknown key "wrong_result"',
    ],
    [
      "a penalty for a normal trigger",
      `${MODELS}scoring: { trigger_penalty: { normal: 1 } }\n`,
      '/scoring/trigger_penalty: unknown key "normal"',
    ],
    ["a negative penalty", `${MODELS}scoring: { hard_fix_penalty: -10 }\n`, "/scoring/hard_fix_penalty"],
    ["convention points above 100", `${MODELS}scoring: { convention: 101 }\n`, "/scoring/convention"],
    ["an infinite threshold", `${MODELS}thresholds: { inline: .inf }\n`, "/thresholds/inline"],
    ["a threshold with three decimals", `${MODELS}thresholds: { inline: 60.004 }\n`, "/thresholds/inline"],
    ["points with three decimals", `${MODELS}scoring: { impact: { broken: 75.004 } }\n`, "/scoring/impact/broken"],
    ["a multiplier above 1", `${MODELS}scoring: { unverified_multiplier: 2 }\n`, "/scoring/unverified_multiplier"],
    ["summary above inline", `${MODELS}thresholds: { inline: 30, summary: 40 }\n`, "summary must not be above inline"],
    ["negative inline comments", `${MODELS}limits: { max_inline_comments: -1 }\n`, "/limits/max_inline_comments"],
    ["negative summary comments", `${MODELS}limits: { max_summary_comments: -1 }\n`, "/limits/max_summary_comments"],
    ["too many summary comments", `${MODELS}limits: { max_summary_comments: 101 }\n`, "/limits/max_summary_comments"],
    [
      "negative extreme penalty",
      `${MODELS}scoring: { trigger_penalty: { extreme: -1 } }\n`,
      "/scoring/trigger_penalty/extreme",
    ],
    [
      "negative worsened origin penalty",
      `${MODELS}scoring: { origin_penalty: { worsened: -1 } }\n`,
      "/scoring/origin_penalty/worsened",
    ],
    [
      "negative pre_existing origin penalty",
      `${MODELS}scoring: { origin_penalty: { pre_existing: -1 } }\n`,
      "/scoring/origin_penalty/pre_existing",
    ],
    ["a zero duration", `${MODELS}limits: { max_duration_minutes: 0 }\n`, "/limits/max_duration_minutes"],
    ["zero judge calls at once", `${MODELS}limits: { max_judge_parallel: 0 }\n`, "/limits/max_judge_parallel"],
    ["17 judge calls at once", `${MODELS}limits: { max_judge_parallel: 17 }\n`, "/limits/max_judge_parallel"],
    ["a fractional judge parallelism", `${MODELS}limits: { max_judge_parallel: 2.5 }\n`, "/limits/max_judge_parallel"],
    ["a quoted judge parallelism", `${MODELS}limits: { max_judge_parallel: "4" }\n`, "/limits/max_judge_parallel"],
    [
      "a zero judge duration",
      `${MODELS}limits: { max_judge_duration_minutes: 0 }\n`,
      "/limits/max_judge_duration_minutes",
    ],
    [
      "a judge duration over six hours",
      `${MODELS}limits: { max_judge_duration_minutes: 361 }\n`,
      "/limits/max_judge_duration_minutes",
    ],
    ["an absolute ignore glob", `${MODELS}ignore: ["/etc/**"]\n`, "/ignore/0"],
    ["an ignore glob that is not a string", `${MODELS}ignore: [1]\n`, "/ignore/0"],
    ["a negated ignore glob", `${MODELS}ignore: ["**/*.lock", "!vendor/**"]\n`, "/ignore/1"],
    ["an ignore glob that starts at the working directory", `${MODELS}ignore: ["./vendor/**"]\n`, "/ignore/0"],
    ["an absolute include glob", `${MODELS}include: ["/x"]\n`, "/include/0"],
    ["an include glob that starts at the working directory", `${MODELS}include: ["x", "./x"]\n`, "/include/1"],
    ["a negated include glob", `${MODELS}include: ["!x"]\n`, "/include/0"],
    ["an include glob that is not a string", `${MODELS}include: [1]\n`, "/include/0"],
    ["an empty include glob", `${MODELS}include: [""]\n`, "/include/0"],
    ["an include that is no list", `${MODELS}include: "**"\n`, "/include"],
    ["an empty skills folder", `${MODELS}skills: { paths: [""] }\n`, "/skills/paths/0"],
    ["a skills folder that is not a string", `${MODELS}skills: { paths: [1] }\n`, "/skills/paths/0"],
    ["a skills folder of 513 characters", `${MODELS}skills: { paths: ["${"s".repeat(513)}"] }\n`, "/skills/paths/0"],
    [
      "a skills folder with a control character",
      `${MODELS}skills: { paths: ["docs/\\tskills"] }\n`,
      "/skills/paths/0: must not contain control characters",
    ],
    [
      "a skills folder with a backslash",
      `${MODELS}skills: { paths: ['docs\\skills'] }\n`,
      "/skills/paths/0: must not contain a backslash",
    ],
    [
      "an absolute skills folder",
      `${MODELS}skills: { paths: ["/etc/skills"] }\n`,
      "/skills/paths/0: must be a directory",
    ],
    [
      "a skills folder that starts at the working directory",
      `${MODELS}skills: { paths: ["docs", "./skills"] }\n`,
      "/skills/paths/1: must be a directory from the repository root",
    ],
    ["a skills folder with a . part", `${MODELS}skills: { paths: ["docs/./skills"] }\n`, "/skills/paths/0"],
    ["a skills folder that is .", `${MODELS}skills: { paths: ["."] }\n`, "/skills/paths/0"],
    ["a skills folder that leaves the repository", `${MODELS}skills: { paths: ["../skills"] }\n`, "/skills/paths/0"],
    ["a skills folder with a .. part", `${MODELS}skills: { paths: ["docs/../skills"] }\n`, "/skills/paths/0"],
    ["a skills folder with an empty part", `${MODELS}skills: { paths: ["docs//skills"] }\n`, "/skills/paths/0"],
    [
      "a skills folder that ends with /",
      `${MODELS}skills: { paths: [".kerpeten/skills/"] }\n`,
      "/skills/paths/0: must be a directory from the repository root, without a leading or trailing /",
    ],
    [
      "a skills folder with a DEL character",
      `${MODELS}skills: { paths: ["docs/\\x7fskills"] }\n`,
      "/skills/paths/0: must not contain control characters",
    ],
    [
      "a skills folder with a C1 control character",
      `${MODELS}skills: { paths: ["docs/\\x9bskills"] }\n`,
      "/skills/paths/0: must not contain control characters",
    ],
    [
      "a skills folder with a NUL character",
      `${MODELS}skills: { paths: ["docs\\0/skills"] }\n`,
      "/skills/paths/0: must not contain control characters",
    ],
    [
      "a skills folder with a newline",
      `${MODELS}skills: { paths: ["docs\\n../etc"] }\n`,
      "/skills/paths/0: must not contain control characters",
    ],
    [
      "a skills folder with a carriage return",
      `${MODELS}skills: { paths: ["docs\\r"] }\n`,
      "/skills/paths/0: must not contain control characters",
    ],
    [
      "a skills folder with a zero-width space",
      `${MODELS}skills: { paths: ["docs/\\u200b../skills"] }\n`,
      "/skills/paths/0: must not contain invisible characters",
    ],
    [
      "a skills folder with a right-to-left override",
      `${MODELS}skills: { paths: ["docs/\\u202eslliks"] }\n`,
      "/skills/paths/0: must not contain invisible characters",
    ],
    [
      "a skills folder that starts with a byte order mark",
      `${MODELS}skills: { paths: ["\\ufeffdocs"] }\n`,
      "/skills/paths/0: must not contain invisible characters",
    ],
    [
      "a skills folder with a line separator",
      `${MODELS}skills: { paths: ["docs\\u2028skills"] }\n`,
      "/skills/paths/0: must not contain invisible characters",
    ],
    [
      "a skills folder with a paragraph separator",
      `${MODELS}skills: { paths: ["docs\\u2029skills"] }\n`,
      "/skills/paths/0: must not contain invisible characters",
    ],
    [
      "a skills folder that leaves the repository with backslashes",
      `${MODELS}skills: { paths: ['..\\skills'] }\n`,
      "/skills/paths/0: must not contain a backslash",
    ],
    [
      "a skills folder that climbs with backslashes",
      `${MODELS}skills: { paths: ['docs\\..\\..\\etc'] }\n`,
      "/skills/paths/0: must not contain a backslash",
    ],
    [
      "a skills folder with a full-width backslash",
      `${MODELS}skills: { paths: ["docs\\uff3c..\\uff3cetc"] }\n`,
      "/skills/paths/0: must not contain a backslash",
    ],
    [
      "a skills folder in the home directory",
      `${MODELS}skills: { paths: ["~/skills"] }\n`,
      "/skills/paths/0: must not start with ~",
    ],
    [
      "a skills folder in the home directory of another user",
      `${MODELS}skills: { paths: ["~root/skills"] }\n`,
      "/skills/paths/0: must not start with ~",
    ],
    [
      "a skills folder on a drive",
      `${MODELS}skills: { paths: ["C:/skills"] }\n`,
      "/skills/paths/0: must not start with a drive letter",
    ],
    [
      "a skills folder relative to a drive",
      `${MODELS}skills: { paths: ["c:skills"] }\n`,
      "/skills/paths/0: must not start with a drive letter",
    ],
    [
      "a skills folder that is the root",
      `${MODELS}skills: { paths: ["/"] }\n`,
      "/skills/paths/0: must be a directory from the repository root",
    ],
    [
      "a skills folder on a network share",
      `${MODELS}skills: { paths: ["//server/share/skills"] }\n`,
      "/skills/paths/0: must be a directory from the repository root",
    ],
    [
      "a skills folder that is ..",
      `${MODELS}skills: { paths: [".."] }\n`,
      "/skills/paths/0: must be a directory from the repository root",
    ],
    [
      "a skills folder that climbs three levels",
      `${MODELS}skills: { paths: ["../../../etc"] }\n`,
      "/skills/paths/0: must be a directory from the repository root",
    ],
    [
      "a skills folder that climbs at its end",
      `${MODELS}skills: { paths: ["docs/.."] }\n`,
      "/skills/paths/0: must be a directory from the repository root",
    ],
    [
      "a skills folder that climbs past the root in its middle",
      `${MODELS}skills: { paths: ["a/b/../../../etc"] }\n`,
      "/skills/paths/0: must be a directory from the repository root",
    ],
    [
      "a skills folder with full-width dots",
      `${MODELS}skills: { paths: ["\\uff0e\\uff0e/etc"] }\n`,
      "/skills/paths/0: must be a directory from the repository root",
    ],
    [
      "a skills folder with a one dot leader pair",
      `${MODELS}skills: { paths: ["docs/\\u2024\\u2024/x"] }\n`,
      "/skills/paths/0: must be a directory from the repository root",
    ],
    [
      "a skills folder with small full stops",
      `${MODELS}skills: { paths: ["\\ufe52\\ufe52/x"] }\n`,
      "/skills/paths/0: must be a directory from the repository root",
    ],
    [
      "a skills folder with a full-width slash",
      `${MODELS}skills: { paths: ["\\uff0fetc/skills"] }\n`,
      "/skills/paths/0: must be a directory from the repository root",
    ],
    [
      "a skills folder of three dots",
      `${MODELS}skills: { paths: ["..."] }\n`,
      "/skills/paths/0: must not have a part that starts with a space or ends with a space or a dot",
    ],
    [
      "a skills folder with a part of dots and a space",
      `${MODELS}skills: { paths: ["docs/.. /x"] }\n`,
      "/skills/paths/0: must not have a part that starts with a space",
    ],
    [
      "a skills folder with a part that is a dot and a space",
      `${MODELS}skills: { paths: [". /skills"] }\n`,
      "/skills/paths/0: must not have a part that starts with a space",
    ],
    [
      "a skills folder with a part that starts with a space",
      `${MODELS}skills: { paths: ["docs/ ../x"] }\n`,
      "/skills/paths/0: must not have a part that starts with a space",
    ],
    [
      "a skills folder with a part that ends with a dot",
      `${MODELS}skills: { paths: ["docs/skills."] }\n`,
      "/skills/paths/0: must not have a part that starts with a space",
    ],
    [
      "a skills folder with a part that ends with a space",
      `${MODELS}skills: { paths: ["docs /skills"] }\n`,
      "/skills/paths/0: must not have a part that starts with a space",
    ],
    [
      "a skills folder with a part that ends with a no-break space",
      `${MODELS}skills: { paths: ["docs/..\\u00a0"] }\n`,
      "/skills/paths/0: must not have a part that starts with a space",
    ],
    [
      "a skills folder with an ideographic space",
      `${MODELS}skills: { paths: ["\\u3000../skills"] }\n`,
      "/skills/paths/0: must not have a part that starts with a space",
    ],
    [
      "a skills folder inside .git",
      `${MODELS}skills: { paths: [".git/hooks"] }\n`,
      "/skills/paths/0: must not have a .git part",
    ],
    [
      "a skills folder that is .GIT",
      `${MODELS}skills: { paths: [".GIT"] }\n`,
      "/skills/paths/0: must not have a .git part",
    ],
    [
      "a skills folder with a .Git part",
      `${MODELS}skills: { paths: ["docs/.Git/skills"] }\n`,
      "/skills/paths/0: must not have a .git part",
    ],
    [
      "a skills folder with a full-width .git part",
      `${MODELS}skills: { paths: ["\\uff0egit/hooks"] }\n`,
      "/skills/paths/0: must not have a .git part",
    ],
    [
      "an escaping skills folder after a good one",
      `${MODELS}skills: { paths: ["docs/skills", "../etc"] }\n`,
      "/skills/paths/1: must be a directory from the repository root",
    ],
    [
      "11 skills folders",
      `${MODELS}skills: { paths: [${Array.from({ length: 11 }, (_, index) => `"s${index}"`).join(", ")}] }\n`,
      "/skills/paths",
    ],
    ["a skills.paths that is no list", `${MODELS}skills: { paths: ".kerpeten/skills" }\n`, "/skills/paths"],
    ["a skills key the schema does not have", `${MODELS}skills: { remote: [] }\n`, '/skills: unknown key "remote"'],
    ["zdr as a string", `${MODELS}openrouter: { zdr: "yes" }\n`, "/openrouter/zdr"],
    ["a list at the root", "- a\n- b\n", "must be a mapping"],
    ["a scalar at the root", "hello\n", "must be a mapping"],
    ["broken YAML", "models: [\n", "not valid YAML"],
  ];

  for (const [name, text, expected] of refused) {
    test(`refuses ${name}`, () => {
      expect(errors(text)).toContain(expected);
    });
  }

  test("takes every scoring key and both thresholds from the file", () => {
    const config = ok(
      `${MODELS}scoring:\n  impact: { security_vuln: 95, data_loss: 94, broken_core: 85, broken: 70, security_hardening: 40, degraded: 35, cosmetic: 5 }\n  trigger_penalty: { unusual: 25, extreme: 60, unknown: 10 }\n  origin_penalty: { worsened: 12, pre_existing: 25 }\n  hard_fix_penalty: 15\n  convention: 50\n  unverified_multiplier: 0.25\nthresholds: { inline: 70, summary: 40 }\n`,
    );

    expect(config.scoring).toEqual({
      impact: {
        security_vuln: 95,
        data_loss: 94,
        broken_core: 85,
        broken: 70,
        security_hardening: 40,
        degraded: 35,
        cosmetic: 5,
      },
      trigger_penalty: { unusual: 25, extreme: 60, unknown: 10 },
      origin_penalty: { worsened: 12, pre_existing: 25 },
      hard_fix_penalty: 15,
      convention: 50,
      unverified_multiplier: 0.25,
    });

    expect(config.thresholds).toEqual({ inline: 70, summary: 40 });
  });

  const retired: [string, string, string][] = [
    ["scoring.priority", "scoring: { priority: { P0: 60, P1: 35, P2: 10 } }", "/scoring/priority"],
    ["scoring.nature", "scoring: { nature: { critical: 25, edge_case: 5 } }", "/scoring/nature"],
    ["the old shape of scoring.fix_effort", "scoring: { fix_effort: { easy: 10, hard: 0 } }", "/scoring/fix_effort"],
    ["scoring.verdict", "scoring: { verdict: { verified: 1, unverified: 0.5 } }", "/scoring/verdict"],
  ];

  for (const [name, text, path] of retired) {
    test(`refuses ${name}, a key of the old scoring, and names the new keys`, () => {
      expect(errors(`${MODELS}${text}\n`)).toBe(
        `${path}: this key is no longer read; scoring now has impact, trigger_penalty, hard_fix_penalty, convention and unverified_multiplier`,
      );
    });
  }

  for (const text of ['tests: ["e2e/**"]', "tests: []"]) {
    test(`refuses ${text}, the key of the test parts a review no longer has`, () => {
      expect(errors(`${MODELS}${text}\n`)).toBe(
        "/tests: this key is no longer read; test files are reviewed in the same parts as the code, so remove the key",
      );
    });
  }

  test("refuses every old scoring key of a file that sets several, beside its other problems", () => {
    expect(
      errors(
        `${MODELS}scoring:\n  priority: { P0: 60 }\n  nature: { critical: 25 }\n  impact: { broken: 101 }\n`,
      ).split("\n"),
    ).toEqual([
      expect.stringContaining("/scoring/impact/broken:"),
      expect.stringContaining("/scoring/priority: this key is no longer read; scoring now has impact"),
      expect.stringContaining("/scoring/nature: this key is no longer read; scoring now has impact"),
    ]);
  });

  test("an old scoring key is not part of a loaded configuration or of its hash", () => {
    const config = ok(MODELS);

    expect(Object.keys(config.scoring).sort()).toEqual([
      "convention",
      "hard_fix_penalty",
      "impact",
      "origin_penalty",
      "trigger_penalty",
      "unverified_multiplier",
    ]);
  });

  test("accepts an api_key_env that names a provider API key", () => {
    for (const name of [
      "OPENROUTER_API_KEY",
      "ANTHROPIC_API_KEY",
      "OPENAI_API_KEY",
      "KIMI_API_KEY",
      "MY_2ND_API_KEY",
    ]) {
      expect(ok(MODELS.replace("KIMI_API_KEY", name)).models.reviewer).toMatchObject({ api_key_env: name });
    }
  });

  test("accepts a chatgpt model with a model id and an effort", () => {
    const config = ok(
      "models:\n  reviewer: { provider: chatgpt, model: gpt-6.1-sol, effort: high }\n  judge: { provider: chatgpt, model: m }\n",
    );

    expect(config.models.reviewer).toEqual({ provider: "chatgpt", model: "gpt-6.1-sol", effort: "high" });
    expect(config.models.judge).toEqual({ provider: "chatgpt", model: "m" });
  });

  test("accepts a context_window on a chatgpt model and on a model with a key", () => {
    const config = ok(
      "models:\n  reviewer: { provider: chatgpt, model: m, context_window: 400000 }\n  judge: { provider: openai, model: m, context_window: 16000 }\n",
    );

    expect(config.models.reviewer).toEqual({ provider: "chatgpt", model: "m", context_window: 400_000 });
    expect(config.models.judge).toMatchObject({ provider: "openai", model: "m", context_window: 16_000 });
  });

  const CHATGPT = "models:\n  reviewer: { provider: chatgpt, model: m }\n  judge: { provider: openai, model: m }\n";

  for (const effort of ["xhigh", "max"] as const) {
    test(`accepts the ${effort} effort on a chatgpt model and refuses it on a key model`, () => {
      expect(ok(CHATGPT.replace("model: m }", `model: m, effort: ${effort} }`)).models.reviewer).toMatchObject({
        effort,
      });

      expect(errors(CHATGPT.replace("openai, model: m }", `openai, model: m, effort: ${effort} }`))).toContain(
        "/models/judge/effort: Invalid option",
      );
    });
  }

  for (const [key, value] of [
    ["api_key_env", "OPENAI_API_KEY"],
    ["base_url", '"https://example.invalid/v1"'],
    ["max_output_tokens", "1000"],
  ] as const) {
    test(`refuses ${key} on a chatgpt model`, () => {
      expect(errors(CHATGPT.replace("model: m }", `model: m, ${key}: ${value} }`))).toContain(`unknown key "${key}"`);
    });
  }

  test("refuses a chatgpt model without a model id", () => {
    expect(errors(CHATGPT.replace("provider: chatgpt, model: m", "provider: chatgpt"))).toContain(
      '/models/reviewer: missing required key "model"',
    );
  });

  for (const url of ["http://localhost:11434/v1", "http://127.0.0.1:1234/v1", "http://[::1]:8080/v1"]) {
    test(`accepts the plain http base_url ${url} of a model server on this machine`, () => {
      expect(ok(MODELS.replace("https://api.kimi.com/coding/v1", url)).models.reviewer).toMatchObject({
        base_url: url,
      });
    });
  }

  test("a backend key is refused with the place its address moved to", () => {
    expect(errors(`${MODELS}backend: { url: "http://kerpeten.internal:8080" }\n`)).toContain(
      "/backend: this key is no longer read; the address of the backend goes with its token into KERPETEN_BACKEND_URL",
    );
  });
});

describe("config_hash", () => {
  test("is the SHA-256 of the defaults-applied config with sorted keys", () => {
    const config = ok(MODELS);
    const { hash, ...rest } = config;

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(new ConfigLoader().hash(rest)).toBe(hash);
  });

  test("does not change with key order or with a default written out", () => {
    const base = ok(MODELS).hash;
    const reordered = `models:\n  judge: { model: some/model, provider: openrouter }\n  reviewer: { api_key_env: KIMI_API_KEY, base_url: "https://api.kimi.com/coding/v1", model: k3.1-pro, provider: anthropic }\n`;

    expect(ok(reordered).hash).toBe(base);
    expect(ok(`${MODELS}thresholds: { inline: 60 }\ncomment_language: en\n`).hash).toBe(base);
    expect(ok(`${MODELS}ignore: []\ninclude: []\n`).hash).toBe(base);
    expect(ok(`${MODELS}skills: { paths: [".kerpeten/skills"] }\n`).hash).toBe(base);
  });

  test("changes when a value changes", () => {
    expect(ok(`${MODELS}thresholds: { inline: 61 }\n`).hash).not.toBe(ok(MODELS).hash);
    expect(ok(`${MODELS}ignore: ["vendor/**"]\n`).hash).not.toBe(ok(MODELS).hash);
    expect(ok(`${MODELS}include: ["vendor/**"]\n`).hash).not.toBe(ok(`${MODELS}ignore: ["vendor/**"]\n`).hash);
    expect(ok(`${MODELS}skills: { paths: [] }\n`).hash).not.toBe(ok(MODELS).hash);
    expect(ok(MODELS.replace("k3.1-pro", "k3.2-pro")).hash).not.toBe(ok(MODELS).hash);
  });
});

describe("ConfigLoader.load", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "kerpeten-config-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("reads a file", () => {
    writeFileSync(join(dir, ".kerpeten.yml"), MODELS);
    expect(new ConfigLoader().load(join(dir, ".kerpeten.yml")).config.ok).toBe(true);
  });

  test("treats a missing file as invalid, since there is no default model", () => {
    const result = new ConfigLoader().load(join(dir, ".kerpeten.yml")).config;

    expect(result.ok).toBe(false);

    if (!result.ok) expect(result.errors.join("\n")).toContain("not found");
  });

  test("refuses a directory, a file that is not UTF-8 and an oversized file", () => {
    mkdirSync(join(dir, "d"));
    expect(new ConfigLoader().load(join(dir, "d")).config.ok).toBe(false);
    writeFileSync(join(dir, "bad.yml"), new Uint8Array([0x6d, 0x3a, 0x20, 0xff, 0xfe]));
    expect(new ConfigLoader().load(join(dir, "bad.yml")).config.ok).toBe(false);
    writeFileSync(join(dir, "big.yml"), `${MODELS}${" ".repeat(1_048_576)}\n`);
    expect(new ConfigLoader().load(join(dir, "big.yml")).config.ok).toBe(false);
  });

  function errorsOf(path: string): string {
    const result = new ConfigLoader().load(path).config;

    expect(result.ok).toBe(false);

    return result.ok ? "" : result.errors.join("\n");
  }

  test("separates the file path from the key that is wrong", () => {
    const path = join(dir, ".kerpeten.yml");

    writeFileSync(path, "models:\n  reviewer: { provider: anthropic, model: m }\n");
    expect(errorsOf(path)).toStartWith(`${path}: /models: `);
    writeFileSync(path, "- a\n");
    expect(errorsOf(path)).toStartWith(`${path}: `);
  });

  test("reports a file that is not UTF-8 as such", () => {
    writeFileSync(join(dir, "bad.yml"), new Uint8Array([0x6d, 0x3a, 0x20, 0xff, 0xfe]));
    expect(errorsOf(join(dir, "bad.yml"))).toContain("not UTF-8");
  });

  test.skipIf(process.getuid?.() === 0)("reports a file it may not read as unreadable, not as bad UTF-8", () => {
    const path = join(dir, ".kerpeten.yml");

    writeFileSync(path, MODELS);
    chmodSync(path, 0o000);

    try {
      const errors = errorsOf(path);

      expect(errors).toContain("cannot be read");
      expect(errors).toContain("EACCES");
      expect(errors).not.toContain("not UTF-8");
    } finally {
      chmodSync(path, 0o600);
    }
  });

  test("reports a path it cannot stat as unreadable instead of missing or throwing", () => {
    const path = join(dir, ".kerpeten.yml");

    symlinkSync(".kerpeten.yml", path);

    const errors = errorsOf(path);

    expect(errors).toContain("cannot be read");
    expect(errors).toContain("ELOOP");
  });

  test("a dangling symlink is still reported as missing", () => {
    const path = join(dir, ".kerpeten.yml");

    symlinkSync("nowhere.yml", path);
    expect(errorsOf(path)).toContain("not found");
  });
});

describe("extra reviews", () => {
  const review = (name: string, prompt = "Look for queries inside loops.") => `  ${name}: { prompt: "${prompt}" }\n`;

  test("are absent by default and then change neither the configuration nor its hash", () => {
    const config = ok(MODELS);

    expect(config).not.toHaveProperty("extra_reviews");
    expect(extraReviews(config)).toEqual([]);
    expect(config.hash).toBe("df8b57ebe25ec6d5740dc40851a08f6eaedca23f36c62c943b285acb74428465");
  });

  test("keep their order and the text of the user, and are part of the hash", () => {
    const config = ok(`${MODELS}extra_reviews:\n${review("tenant-isolation", " Keep {{x}} \\n")}${review("api-2")}`);

    expect(extraReviews(config)).toEqual([
      { name: "tenant-isolation", prompt: " Keep {{x}} \n" },
      { name: "api-2", prompt: "Look for queries inside loops." },
    ]);

    expect(config.hash).not.toBe(ok(MODELS).hash);
  });

  const NAME =
    "the name of an extra review must be a lowercase word of at most 32 letters, digits and hyphens that starts with a letter";

  test.each([
    [
      `${review("a")}${review("b")}${review("c")}${review("d")}`,
      "/extra_reviews: at most 3 extra reviews can be set, not 4",
    ],
    [review("Performance"), `/extra_reviews/Performance: ${NAME}`],
    [review("2fast"), `/extra_reviews/2fast: ${NAME}`],
    [review("a_b"), `/extra_reviews/a_b: ${NAME}`],
    [review("a".repeat(33)), `/extra_reviews/${"a".repeat(33)}: ${NAME}`],
    [review("speed", "  "), "/extra_reviews/speed/prompt: must not be blank; write what this review looks for"],
    [review("speed", "x".repeat(20_001)), "/extra_reviews/speed/prompt: Too big"],
    ["  speed: {}\n", '/extra_reviews/speed: missing required key "prompt"'],
    ['  speed: { prompt: "x", model: m }\n', '/extra_reviews/speed: unknown key "model"'],
  ])("refuses %#", (text, message) => {
    expect(errors(`${MODELS}extra_reviews:\n${text}`)).toContain(message);
  });

  test("takes a prompt of 20,000 characters and a name of 32", () => {
    expect(extraReviews(ok(`${MODELS}extra_reviews:\n${review("a".repeat(32), "x".repeat(20_000))}`))).toHaveLength(1);
  });
});
