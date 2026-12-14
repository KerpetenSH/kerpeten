import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import type { Class } from "@asenajs/ioc";
import { ExitCode } from "@kerpetensh/harness-kit";
import { runKerpeten } from "../../src/app/app-utils.ts";
import { KerpetenApp } from "../../src/app/KerpetenApp.ts";
import { McpServers } from "../../src/capability/mcp/McpServers.ts";
import { Skills } from "../../src/capability/skills/Skills.ts";
import { commit, sh, tempRepo, write } from "../capability/git/git-utils.ts";
import { BrokenSkills } from "../capability/mcp/BrokenSkills.ts";
import { FakeMcpServer } from "../capability/mcp/FakeMcpServer.ts";
import { QuickMcpServers } from "../capability/mcp/QuickMcpServers.ts";
import type { FakeMcpMode } from "../capability/mcp/types/fake-mcp.ts";
import { skillText } from "../capability/skills/skills-utils.ts";
import { mockClient, mockReviewer, promptText, savedFindings } from "../test-utils.ts";

const CONFIG = `models:
  reviewer: { provider: anthropic, model: m-reviewer }
  judge: { provider: anthropic, model: m-judge }
`;

const TOKEN = "acme-secret-4f9a2c";

const ERRORS_BODY = "Every error names the file it failed on.\n";

const STYLE_BODY = "Prefer early returns.\n";

const finding = {
  file: "src/a.ts",
  start_line: 2,
  end_line: 2,
  category: "bug",
  title: "Division by zero",
  body: "y can be 0",
  fix: "Throw when y is 0.",
  evidence: [{ location: "src/a.ts:2", note: "no guard" }],
};

const READ_ACME = { toolCalls: [{ name: "read_skill", input: { skill: "acme:review/errors" } }] };

const dirs: string[] = [];

const servers: FakeMcpServer[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });

  for (const server of servers.splice(0)) await server.stop();
});

function serve(mode: FakeMcpMode, skills: ConstructorParameters<typeof FakeMcpServer>[1] = []): FakeMcpServer {
  const server = new FakeMcpServer(mode, skills).start();

  servers.push(server);

  return server;
}

function acme(mode: FakeMcpMode = "skills"): FakeMcpServer {
  return serve(mode, [{ path: "review/errors", description: "How errors are reported.", body: ERRORS_BODY }]);
}

function docs(): FakeMcpServer {
  return serve("skills", [{ path: "style", description: "The style of the code.", body: STYLE_BODY }]);
}

function mcpConfig(entries: readonly string[]): string {
  return `${CONFIG}mcp:\n${entries.map((entry) => `  - ${entry}\n`).join("")}`;
}

function repo(config: string): string {
  const dir = tempRepo("kerpeten-cli-mcp-");

  dirs.push(dir);

  write(dir, {
    "src/a.ts": "export const a = 1;\n",
    ".kerpeten.yml": config,
    ".kerpeten/skills/x/SKILL.md": skillText("x", "How the repository is laid out.", "Keep one class per file.\n"),
  });

  commit(dir, "base");
  sh(dir, ["checkout", "-q", "-b", "feature"]);
  write(dir, { "src/a.ts": "export const a = 1;\nexport const div = (x: number, y: number) => x / y;\n" });
  commit(dir, "add div");

  return dir;
}

async function review(
  cwd: string,
  env: Record<string, string>,
  options: {
    readonly flags?: readonly string[];
    readonly script?: Parameters<typeof mockClient>[0];
    readonly replaced?: readonly Class[];
  } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const reviewer = mockReviewer(options.script ?? savedFindings([finding]));
  const judge = mockClient([]);
  let created = 0;

  const code = await runKerpeten(
    {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: { ANTHROPIC_API_KEY: "test-key", PATH: process.env.PATH ?? "", ...env },
      cwd,
      now: () => 0,
      createClient: () => {
        created += 1;

        return created === 1 ? reviewer.client : judge.client;
      },
    },
    ["review", "--dry-run", "--base", "main", ...(options.flags ?? [])],
    components(options.replaced ?? []),
  );

  return { code, out: out.join("\n"), err: err.join("\n"), reviewerCalls: reviewer.calls };
}

function components(replaced: readonly Class[]): Class[] {
  const doubles = [QuickMcpServers, ...replaced];
  const left = new Set<Class>([McpServers, ...(replaced.includes(BrokenSkills) ? [Skills] : [])]);

  return [...KerpetenApp.COMPONENTS.filter((component) => !left.has(component)), ...doubles];
}

async function closedStreams(server: FakeMcpServer): Promise<{ readonly opened: number; readonly closed: number }> {
  for (let tries = 0; tries < 50 && server.streamsClosed.closed < server.streamsClosed.opened; tries += 1) {
    await Bun.sleep(10);
  }

  return server.streamsClosed;
}

describe("kerpeten review --dry-run: MCP servers", () => {
  test("an MCP server KERPETEN_TRUSTED_ENDPOINTS does not name stops the review before it gets a request", async () => {
    const server = acme();
    const dir = repo(mcpConfig([`{ name: acme, url: "${server.url}", token_env: ACME_TOKEN }`]));
    const result = await review(dir, { ACME_TOKEN: TOKEN, KERPETEN_TRUSTED_ENDPOINTS: `MCP=${server.url}` });

    expect(result.code).toBe(ExitCode.USAGE);

    expect(result.err).toContain(
      `.kerpeten.yml names the MCP server acme at ${server.url}; if you trust it, add "ACME_TOKEN=${server.url}" to KERPETEN_TRUSTED_ENDPOINTS`,
    );

    expect(server.requests).toEqual([]);
    expect(result.reviewerCalls).toEqual([]);
    expect(result.out).toBe("");
  });

  test("a server without token_env is trusted only as MCP=<url>", async () => {
    const server = docs();
    const dir = repo(mcpConfig([`{ name: docs, url: "${server.url}" }`]));
    const result = await review(dir, { KERPETEN_TRUSTED_ENDPOINTS: `DOCS_TOKEN=${server.url}` });

    expect(result.code).toBe(ExitCode.USAGE);
    expect(result.err).toContain(`add "MCP=${server.url}" to KERPETEN_TRUSTED_ENDPOINTS`);
    expect(server.requests).toEqual([]);
  });

  test("a trusted server whose token variable is missing or empty stops the review before it gets a request", async () => {
    const server = acme();
    const dir = repo(mcpConfig([`{ name: acme, url: "${server.url}", token_env: ACME_TOKEN }`]));

    for (const env of [{}, { ACME_TOKEN: " " }]) {
      const result = await review(dir, { ...env, KERPETEN_TRUSTED_ENDPOINTS: `ACME_TOKEN=${server.url}` });

      expect(result.code).toBe(ExitCode.USAGE);
      expect(result.err).toContain("the token of the MCP server acme is missing; set ACME_TOKEN");
      expect(result.reviewerCalls).toEqual([]);
    }

    expect(server.requests).toEqual([]);
  });

  test("the skills of two servers are listed beside the repository's, a remote skill is read, and the token goes only as a bearer token", async () => {
    const withToken = acme();
    const without = docs();

    const dir = repo(
      mcpConfig([
        `{ name: acme, url: "${withToken.url}", token_env: ACME_TOKEN }`,
        `{ name: docs, url: "${without.url}" }`,
      ]),
    );

    const env = { ACME_TOKEN: TOKEN, KERPETEN_TRUSTED_ENDPOINTS: `ACME_TOKEN=${withToken.url},MCP=${without.url}` };
    const json = await review(dir, env, { flags: ["--json"], script: [READ_ACME, ...savedFindings([finding])] });

    expect(json.code).toBe(0);

    const prompt = promptText(json.reviewerCalls[0]);

    expect(prompt).toContain(
      "Skills of the project (repo: skills as on the branch the change goes into, the others from the MCP server their id starts with;",
    );

    expect(prompt).toContain("repo:x");
    expect(prompt).toContain("acme:review/errors");
    expect(prompt).toContain("docs:style");
    expect(JSON.stringify(json.reviewerCalls[1]?.prompt)).toContain(ERRORS_BODY.trim());

    const requests = [...withToken.requests, ...without.requests];

    expect(withToken.requests.some((request) => request.verb === "GET")).toBe(true);
    expect(withToken.requests.every((request) => request.headers.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(without.requests.length).toBeGreaterThan(0);
    expect(without.requests.every((request) => request.headers.authorization === undefined)).toBe(true);
    expect(requests.some((request) => request.url.includes(TOKEN))).toBe(false);

    const printed = JSON.parse(json.out);

    expect(printed.skills.map((skill: { id: string; read: boolean }) => [skill.id, skill.read])).toEqual([
      ["acme:review/errors", true],
      ["docs:style", false],
      ["repo:x", false],
    ]);

    expect(printed.mcp_servers).toEqual([
      { name: "acme", connected: true, skills: 1 },
      { name: "docs", connected: true, skills: 1 },
    ]);

    expect(json.err).toContain('"mcp server connected" command=review server=acme');
    expect(`${json.out}\n${json.err}`).not.toContain(TOKEN);

    const text = await review(dir, env);

    expect(text.code).toBe(0);
    expect(text.out).toContain("mcp servers: acme (1 skill), docs (1 skill)");
    expect(text.out).not.toContain("mcp servers left out");
  });

  test("a server that is down or too late is left out with its reason and one without the Skills extension gives no skills", async () => {
    const stopped = acme();
    const downUrl = stopped.url;

    await stopped.stop();

    const late = acme("slow");
    const plain = serve("plain");

    const dir = repo(
      mcpConfig([
        `{ name: down, url: "${downUrl}" }`,
        `{ name: late, url: "${late.url}" }`,
        `{ name: plain, url: "${plain.url}" }`,
      ]),
    );

    const env = { KERPETEN_TRUSTED_ENDPOINTS: `MCP=${downUrl} MCP=${late.url} MCP=${plain.url}` };
    const json = await review(dir, env, { flags: ["--json"] });

    expect(json.code).toBe(0);
    expect(json.reviewerCalls.length).toBeGreaterThan(0);

    const printed = JSON.parse(json.out);
    const [down, slow, quiet] = printed.mcp_servers;

    expect(down).toMatchObject({ name: "down", connected: false, skills: 0 });
    expect(down.reason).toContain("the MCP server down did not start");
    expect(slow).toMatchObject({ name: "late", connected: false, skills: 0 });
    expect(slow.reason).toContain("the MCP server late did not start");
    expect(quiet).toEqual({ name: "plain", connected: true, skills: 0 });
    expect(printed.unlisted_skill_sources).toEqual([]);
    expect(printed.skills.map((skill: { id: string }) => skill.id)).toEqual(["repo:x"]);

    expect(json.err).toContain('"mcp server left out" command=review server=down');
    expect(json.err).toContain('"mcp server left out" command=review server=late');
    expect(json.err).not.toContain("server=plain reason");

    const text = await review(dir, env);

    expect(text.out).toContain("mcp servers: down (left out), late (left out), plain (0 skills)");
    expect(text.out).toContain("mcp servers left out: 2");
    expect(text.out).toContain("  down (the MCP server down did not start");
  });

  const mismatches: [FakeMcpMode, string][] = [
    ["tampered", "its size differs from the listing"],
    ["swapped", "its digest differs from the listing"],
  ];

  test.each(mismatches)("a remote skill whose file is %s never reaches the model", async (mode, reason) => {
    const server = acme(mode);
    const dir = repo(mcpConfig([`{ name: acme, url: "${server.url}" }`]));
    const env = { KERPETEN_TRUSTED_ENDPOINTS: `MCP=${server.url}` };
    const result = await review(dir, env, { flags: ["--json"], script: [READ_ACME, ...savedFindings([finding])] });

    expect(result.code).toBe(0);
    expect(JSON.stringify(result.reviewerCalls)).not.toContain(ERRORS_BODY.trim());

    const remote = JSON.parse(result.out).skills.find((skill: { id: string }) => skill.id === "acme:review/errors");

    expect(remote.read).toBe(false);
    expect(JSON.stringify(result.reviewerCalls[1]?.prompt)).toContain(reason);
  });

  test("a server that connects but cannot list its skills says why in its own entry", async () => {
    const server = acme("unlisted");
    const dir = repo(mcpConfig([`{ name: acme, url: "${server.url}" }`]));
    const env = { KERPETEN_TRUSTED_ENDPOINTS: `MCP=${server.url}` };
    const json = await review(dir, env, { flags: ["--json"] });

    expect(json.code).toBe(0);

    const [entry] = JSON.parse(json.out).mcp_servers;

    expect(entry).toMatchObject({ name: "acme", connected: true, skills: 0 });

    expect(entry.reason).toBe(
      "the MCP server acme could not list its skills: the server answered with the error code -32603",
    );

    const text = await review(dir, env);

    expect(text.out).toContain("mcp servers: acme (skills not listed: ");
    expect(text.out).toContain("could not list its skills");
  });

  test("a server that echoes the token in its error body leaves it in no log line and not in the JSON", async () => {
    const server = acme("echo");
    const dir = repo(mcpConfig([`{ name: acme, url: "${server.url}", token_env: ACME_TOKEN }`]));
    const env = { ACME_TOKEN: TOKEN, KERPETEN_TRUSTED_ENDPOINTS: `ACME_TOKEN=${server.url}` };
    const json = await review(dir, env, { flags: ["--json"] });

    expect(json.code).toBe(0);
    expect(server.requests.length).toBeGreaterThan(0);

    const [left] = JSON.parse(json.out).mcp_servers;

    expect(left).toMatchObject({ name: "acme", connected: false });
    expect(left.reason).toContain("refused: Bearer [token]");
    expect(`${json.out}\n${json.err}`).not.toContain(TOKEN);

    const text = await review(dir, env);

    expect(`${text.out}\n${text.err}`).not.toContain(TOKEN);
  });

  test("a token with whitespace around it goes trimmed into the header and is kept out of the output all the same", async () => {
    const server = acme("echo");
    const dir = repo(mcpConfig([`{ name: acme, url: "${server.url}", token_env: ACME_TOKEN }`]));
    const env = { ACME_TOKEN: ` ${TOKEN} `, KERPETEN_TRUSTED_ENDPOINTS: `ACME_TOKEN=${server.url}` };
    const json = await review(dir, env, { flags: ["--json"] });

    expect(json.code).toBe(0);
    expect(server.requests.length).toBeGreaterThan(0);
    expect(server.requests.every((request) => request.headers.authorization === `Bearer ${TOKEN}`)).toBe(true);
    expect(JSON.parse(json.out).mcp_servers[0].reason).toContain("refused: Bearer [token]");
    expect(`${json.out}\n${json.err}`).not.toContain(TOKEN);
  });

  test("the servers are closed after a review that ended well and after one that threw", async () => {
    const server = acme();
    const dir = repo(mcpConfig([`{ name: acme, url: "${server.url}" }`]));
    const env = { KERPETEN_TRUSTED_ENDPOINTS: `MCP=${server.url}` };
    const ended = await review(dir, env);
    const afterEnded = await closedStreams(server);

    expect(ended.code).toBe(0);
    expect(afterEnded.opened).toBeGreaterThan(0);
    expect(afterEnded.closed).toBe(afterEnded.opened);

    const threw = await review(dir, env, { replaced: [BrokenSkills] });
    const afterThrew = await closedStreams(server);

    expect(threw.code).toBe(ExitCode.FAILED);
    expect(threw.err).toContain(BrokenSkills.FAILURE);
    expect(afterThrew.opened).toBeGreaterThan(afterEnded.opened);
    expect(afterThrew.closed).toBe(afterThrew.opened);
  });
});
