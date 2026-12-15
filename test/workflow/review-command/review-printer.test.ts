import { describe, expect, test } from "bun:test";
import { startKerpeten } from "../../../src/app/app-utils.ts";
import { KerpetenApp } from "../../../src/app/KerpetenApp.ts";
import { emptyReport } from "../../../src/workflow/review/review-utils.ts";
import type {
  ConfigSource,
  ReportedGuide,
  ReviewResult,
  SkillReport,
} from "../../../src/workflow/review/types/review-workflow.ts";
import { ReviewPrinter } from "../../../src/workflow/review-command/ReviewPrinter.ts";

const DIGEST = `sha256:${"a".repeat(64)}`;

const BASE_CONFIG: ConfigSource = { from: "base", targetSha: "1".repeat(40), changed: false };

async function printed(
  skills: SkillReport | undefined,
  json: boolean,
  config: ConfigSource = BASE_CONFIG,
  guide?: ReportedGuide,
): Promise<string[]> {
  const out: string[] = [];

  const { app } = await startKerpeten(
    { io: { out: (line) => out.push(line), err: () => {} }, env: {} },
    KerpetenApp.COMPONENTS,
  );

  const report = emptyReport({
    baseSha: "1".repeat(40),
    headSha: "2".repeat(40),
    changedFiles: [],
    skippedFiles: [],
    promptVersion: "v14",
  });

  const result: ReviewResult = {
    ...report,
    ...(skills === undefined ? {} : { skills }),
    ...(guide === undefined ? {} : { guide }),
  };

  try {
    (await app.resolve(ReviewPrinter)).print(result, json, config);
  } finally {
    await app.stop();
  }

  return out;
}

describe("review printer: skills", () => {
  const skills: SkillReport = {
    uses: [
      {
        id: "repo:closed",
        origin: "repo",
        read: true,
        digest: DIGEST,
        closed: "SKILL.md is 5 bytes and its listing says 4",
      },
      { id: "repo:read", origin: "repo", read: true, digest: DIGEST },
      { id: "repo:unread", origin: "repo", read: false },
    ],
    skipped: [{ origin: "repo", path: "twice", reason: "the source lists this path twice" }],
    unlisted: [{ origin: "org", reason: "the server did not answer in 10 s" }],
    servers: [],
  };

  test("the text names each skill with what became of it on one line, and each skill left out with its reason", async () => {
    expect((await printed(skills, false)).slice(1, 6)).toEqual([
      "skills: repo:closed (closed: SKILL.md is 5 bytes and its listing says 4), repo:read (read), repo:unread (not read)",
      "skipped skills: 1",
      "  repo:twice (the source lists this path twice)",
      "skill sources not listed: 1",
      "  org (the server did not answer in 10 s)",
    ]);
  });

  test("the JSON has the digest when it is known and the reason of a closed skill", async () => {
    const [line] = await printed(skills, true);
    const output = JSON.parse(line ?? "");

    expect(output.skills).toEqual([
      {
        id: "repo:closed",
        origin: "repo",
        digest: DIGEST,
        read: true,
        closed: "SKILL.md is 5 bytes and its listing says 4",
      },
      { id: "repo:read", origin: "repo", digest: DIGEST, read: true },
      { id: "repo:unread", origin: "repo", read: false },
    ]);

    expect(output.skipped_skills).toEqual([
      { origin: "repo", path: "twice", reason: "the source lists this path twice" },
    ]);

    expect(output.unlisted_skill_sources).toEqual([{ origin: "org", reason: "the server did not answer in 10 s" }]);
    expect(output).not.toHaveProperty("mcp_servers");
  });

  test("the MCP servers come after the skill sources, each with its skills, and each one left out with its reason", async () => {
    const servers: SkillReport["servers"] = [
      { name: "acme", connected: true, skills: 1 },
      { name: "docs", connected: true, skills: 0 },
      { name: "down", connected: false, skills: 0, reason: "the MCP server down did not start: fetch failed" },
    ];

    const text = await printed({ ...skills, servers }, false);

    expect(text.slice(6, 9)).toEqual([
      "mcp servers: acme (1 skill), docs (0 skills), down (left out)",
      "mcp servers left out: 1",
      "  down (the MCP server down did not start: fetch failed)",
    ]);

    const [line] = await printed({ ...skills, servers }, true);

    expect(JSON.parse(line ?? "").mcp_servers).toEqual([
      { name: "acme", connected: true, skills: 1 },
      { name: "docs", connected: true, skills: 0 },
      { name: "down", connected: false, skills: 0, reason: "the MCP server down did not start: fetch failed" },
    ]);
  });

  test("a result without skills prints what it printed before there were skills", async () => {
    expect(await printed(undefined, false)).toEqual([
      "review: 111111111111..222222222222, 0 changed files, prompt reviewer v14",
      "findings: 0",
      "tool calls: 0",
      "judge tool calls: 0",
    ]);

    expect(await printed(undefined, true)).toEqual([
      `{"config":{"file":".kerpeten.yml","from":"base","base_commit":"${"1".repeat(40)}","change_differs":false},"review_scope":"full","parts":[],"not_reviewed_files":[],"skipped_files":[],"findings":[],"usage":[]}`,
    ]);
  });
});

describe("review printer: configuration", () => {
  test("the JSON says that the settings of the change are not in force when the base commit has other ones", async () => {
    const [line] = await printed(undefined, true, { ...BASE_CONFIG, changed: true });

    expect(JSON.parse(line ?? "").config).toEqual({
      file: ".kerpeten.yml",
      from: "base",
      base_commit: "1".repeat(40),
      change_differs: true,
    });
  });

  test("the JSON says why the review took the file of the change", async () => {
    const reason = `the commit ${"1".repeat(40)} has no .kerpeten.yml`;
    const [line] = await printed(undefined, true, { ...BASE_CONFIG, from: "change", changed: true, reason });

    expect(JSON.parse(line ?? "").config).toEqual({
      file: ".kerpeten.yml",
      from: "change",
      base_commit: "1".repeat(40),
      change_differs: true,
      reason,
    });
  });

  test("the text output does not name the configuration", async () => {
    expect(await printed(undefined, false, { ...BASE_CONFIG, changed: true })).toEqual(await printed(undefined, false));
  });
});

describe("review printer: guide", () => {
  const long = `src/${"deep/".repeat(60)}two  spaces.ts`;
  const broken = "src/new\nline.ts";

  const guide: ReportedGuide = {
    kind: "guide",
    guide: {
      headSha: "2".repeat(40),
      summary: "Adds a helper.",
      stages: [{ name: "helper", status: "new" }],
      stops: [
        {
          title: "The helper",
          files: [long],
          check: "The zero case.",
          depth: "careful",
          findings: [{ file: long, start_line: 1234, end_line: 1240, title: "Zero", priority: "P1", score: 80 }],
        },
      ],
      mechanical: [{ path: broken, rule: "lockfile" }],
      notReviewed: [long],
      otherFindings: [],
    },
  };

  test("the text shows each path whole: never cut, its spaces kept, a control character escaped", async () => {
    const lines = await printed(undefined, false, BASE_CONFIG, guide);

    expect(long.length).toBeGreaterThan(300);
    expect(lines).toContain(`    files ${long}`);
    expect(lines).toContain(`    finding ${long}:1234-1240 P1 score 80: Zero`);
    expect(lines).toContain(`    ${long}`);
    expect(lines).toContain(`    "src/new\\nline.ts" (lockfile)`);
  });
});
