import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { type PermissionGrant, type SkillSource, Toolbox, type ToolOutcome, toolSpec } from "@kerpetensh/harness-kit";
import { Permission } from "../../src/capability/Permission.ts";
import { Skills } from "../../src/capability/skills/Skills.ts";
import { ReadSkillTool } from "../../src/tools/read-skill/ReadSkillTool.ts";
import { ToolLimits } from "../../src/tools/ToolLimits.ts";
import { openRun } from "../app/app-utils.ts";
import { MemorySkillSource } from "../capability/mcp/MemorySkillSource.ts";
import { skillRepo, skillText } from "../capability/skills/skills-utils.ts";

const FOLDER = ".kerpeten/skills";

const ALL: PermissionGrant = { group: "all", every: true };

const MANIFEST = skillText("x", "How errors are handled.", "Wrap every error.\nNever swallow one.\n");

let dir: string;
let target: string;

beforeAll(() => {
  const made = skillRepo(
    {
      [`${FOLDER}/x/SKILL.md`]: MANIFEST,
      [`${FOLDER}/x/ref/guide.md`]: "one\ntwo\nthree\nfour\n",
      [`${FOLDER}/x/ref/long.md`]: `${Array.from({ length: 2500 }, (_, index) => `l${index + 1}`).join("\n")}\n`,
      [`${FOLDER}/x/ref/wide.md`]: `${"x".repeat(1000)}\n`.repeat(400),
      [`${FOLDER}/x/ref/line.md`]: `short\n${"y".repeat(ToolLimits.READ_FILE_MAX_LINE_CHARS + 1)}\n`,
      [`${FOLDER}/x/bin.dat`]: new Uint8Array([1, 0, 2, 3]),
      [`${FOLDER}/x/latin.txt`]: new Uint8Array([0x63, 0x61, 0x66, 0xe9]),
      [`${FOLDER}/y/SKILL.md`]: skillText("y", "The neighbour of x."),
      "src/secret.ts": "export const secret = 1;\n",
    },
    { [`${FOLDER}/x/ref/guide.md`]: "as the change has it\n", [`${FOLDER}/x/added.md`]: "only in the change\n" },
  );

  dir = made.dir;
  target = made.target;
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function tool(grant: PermissionGrant = ALL, open = true, servers: readonly SkillSource[] = []) {
  const run = await openRun({ repo: dir }, { grant });
  const skills = await run.ready(Skills);

  if (open) await skills.open(target, [FOLDER], servers);

  const toolbox = new Toolbox([{ spec: toolSpec(ReadSkillTool), handler: new ReadSkillTool() }], run);

  return { skills, read: (input: unknown) => toolbox.execute("read_skill", input) };
}

function output(result: ToolOutcome): Record<string, unknown> {
  if (!result.ok) throw new Error(result.error);

  return result.output as Record<string, unknown>;
}

function errorOf(result: ToolOutcome): string {
  if (result.ok) throw new Error(`expected an error, got ${JSON.stringify(result.output)}`);

  return result.error;
}

describe("read_skill", () => {
  test("reads the SKILL.md of a skill when no file is named, with the fields of read_file", async () => {
    const { read, skills } = await tool();

    expect(output(await read({ skill: "repo:x" }))).toEqual({
      skill: "repo:x",
      file: "SKILL.md",
      start_line: 1,
      end_line: 6,
      total_lines: 6,
      truncated: false,
      content:
        "1\t---\n2\tname: x\n3\tdescription: How errors are handled.\n4\t---\n5\tWrap every error.\n6\tNever swallow one.",
    });

    expect(Object.keys(output(await read({ skill: "repo:x" })))).toEqual([
      "skill",
      "file",
      "start_line",
      "end_line",
      "total_lines",
      "truncated",
      "content",
    ]);

    expect(skills.uses().map((use) => [use.id, use.read])).toEqual([
      ["repo:x", true],
      ["repo:y", false],
    ]);
  });

  test("reads a named file and a line range, as the target commit has the file", async () => {
    const { read } = await tool();

    expect(output(await read({ skill: "repo:x", file: "ref/guide.md", start_line: 2, end_line: 3 }))).toEqual({
      skill: "repo:x",
      file: "ref/guide.md",
      start_line: 2,
      end_line: 3,
      total_lines: 4,
      truncated: false,
      content: "2\ttwo\n3\tthree",
    });

    expect(output(await read({ skill: "repo:x", file: "ref/guide.md", start_line: 4, end_line: 9 })).content).toBe(
      "4\tfour",
    );
  });

  test("caps a call at the page limits of read_file and gives the start_line to continue with", async () => {
    const { read } = await tool();
    const long = output(await read({ skill: "repo:x", file: "ref/long.md" }));

    expect(long).toMatchObject({ start_line: 1, end_line: 2000, total_lines: 2500, truncated: true });
    expect(long.end_line).toBe(ToolLimits.READ_FILE_MAX_LINES);
    expect(long.notice).toBe("Output truncated. If you need more of this file, continue with start_line 2001.");

    const next = output(await read({ skill: "repo:x", file: "ref/long.md", start_line: 2001 }));

    expect(next).toMatchObject({ start_line: 2001, end_line: 2500, total_lines: 2500, truncated: false });
    expect(next.notice).toBeUndefined();
    expect(String(next.content).split("\n")[0]).toBe("2001\tl2001");

    const wide = output(await read({ skill: "repo:x", file: "ref/wide.md" }));

    expect(Buffer.byteLength(String(wide.content))).toBeLessThanOrEqual(ToolLimits.READ_FILE_MAX_BYTES);
    expect(wide.truncated).toBe(true);

    expect(wide.notice).toBe(
      `Output truncated. If you need more of this file, continue with start_line ${Number(wide.end_line) + 1}.`,
    );
  });

  test("cuts a long line with the mark of read_file and names the cut line", async () => {
    const { read } = await tool();
    const result = output(await read({ skill: "repo:x", file: "ref/line.md" }));

    expect(result.cut_lines).toEqual([2]);

    expect(String(result.content).split("\n")[1]).toBe(
      `2\t${"y".repeat(ToolLimits.READ_FILE_MAX_LINE_CHARS)}${ToolLimits.LINE_CUT_SUFFIX}`,
    );
  });

  test("answers a start_line past the end with the last lines of the file and says so", async () => {
    const { read } = await tool();

    expect(output(await read({ skill: "repo:x", file: "ref/guide.md", start_line: 99 }))).toEqual({
      skill: "repo:x",
      file: "ref/guide.md",
      start_line: 1,
      end_line: 4,
      total_lines: 4,
      truncated: false,
      notice: "start_line 99 is past the end of the file (4 lines); showing its last 4 lines.",
      content: "1\tone\n2\ttwo\n3\tthree\n4\tfour",
    });
  });

  test("refuses a file outside the listing, a path that leaves the skill and a file only the change adds", async () => {
    const { read } = await tool();
    const files = "SKILL.md, bin.dat, latin.txt, ref/guide.md, ref/line.md, ref/long.md, ref/wide.md";

    for (const file of [
      "missing.md",
      "../y/SKILL.md",
      "ref/../SKILL.md",
      "../../../src/secret.ts",
      "/etc/hostname",
      "added.md",
      "ref",
    ]) {
      expect(errorOf(await read({ skill: "repo:x", file }))).toBe(
        `the skill repo:x has no file ${JSON.stringify(file)}; its files are: ${files}`,
      );
    }
  });

  test("refuses an unknown skill, a binary file, a file that is not UTF-8 and a reversed range", async () => {
    const { read, skills } = await tool();

    for (const skill of ["repo:z", "x", "org:x", ".kerpeten/skills/x"]) {
      expect(errorOf(await read({ skill }))).toBe(
        `no skill has the id ${JSON.stringify(skill)}; the ids are the ones of the skill list`,
      );
    }

    expect(errorOf(await read({ skill: "repo:x", file: "bin.dat" }))).toBe("binary file");

    expect(errorOf(await read({ skill: "repo:x", file: "latin.txt" }))).toBe(
      "the file latin.txt of the skill repo:x is not UTF-8 text",
    );

    expect(errorOf(await read({ skill: "repo:y", start_line: 3, end_line: 2 }))).toBe(
      "end_line must not be before start_line",
    );

    expect(skills.uses().find((use) => use.id === "repo:y")?.read).toBe(false);
  });

  test("refuses input that does not match the tool schema", async () => {
    const { read } = await tool();

    for (const input of [
      {},
      { skill: "" },
      { skill: "s".repeat(513) },
      { skill: 1 },
      { skill: "repo:x", file: "" },
      { skill: "repo:x", start_line: 0 },
      { skill: "repo:x", end_line: 1.5 },
      { skill: "repo:x", path: "SKILL.md" },
      null,
      "repo:x",
    ]) {
      expect(errorOf(await read(input))).toContain("invalid input");
    }
  });

  test("in a run that never opened its skills every read says that there are none", async () => {
    const { read } = await tool(ALL, false);

    expect(errorOf(await read({ skill: "repo:x" }))).toBe("there are no skills in this run");
  });

  test("a run whose permission group does not give skills:read still offers the tool, but its call fails", async () => {
    const paths: PermissionGrant = {
      group: "paths",
      every: false,
      permissions: [Permission.REPO_READ, Permission.REPO_SEARCH],
    };

    const { read } = await tool(paths);

    expect(await read({ skill: "repo:x" })).toEqual({
      ok: false,
      error:
        'read_skill failed: ReadSkillTool.skills needs the capability skills, which the permission group "paths" does not give',
    });

    const given: PermissionGrant = { group: "skills", every: false, permissions: [Permission.SKILLS_READ] };

    expect(output(await (await tool(given)).read({ skill: "repo:y" })).total_lines).toBe(5);
  });

  test("a skill of an MCP server is read only when the permission group gives mcp-servers:read", async () => {
    const server = [new MemorySkillSource("acme")];

    expect(output(await (await tool(ALL, true, server)).read({ skill: "acme:guide" })).content).toBe(
      `1\t---\n2\tname: guide\n3\tdescription: A guide of a server.\n4\t---\n5\t${MemorySkillSource.BODY}`,
    );

    const skillsOnly: PermissionGrant = { group: "skills", every: false, permissions: [Permission.SKILLS_READ] };
    const { read } = await tool(skillsOnly, true, server);

    expect(errorOf(await read({ skill: "acme:guide" }))).toBe(
      "reading a skill of an MCP server needs the permission mcp-servers:read",
    );

    expect(output(await read({ skill: "repo:y" })).total_lines).toBe(5);
  });

  test("states its limits from the constants that enforce them", () => {
    const { description } = toolSpec(ReadSkillTool);

    expect(description).toContain(`at most ${ToolLimits.READ_FILE_MAX_LINES} lines`);
    expect(description).toContain(`${ToolLimits.READ_FILE_MAX_BYTES / 1024} KB`);
    expect(description).toContain(`${ToolLimits.READ_FILE_MAX_LINE_CHARS} characters`);
  });
});
