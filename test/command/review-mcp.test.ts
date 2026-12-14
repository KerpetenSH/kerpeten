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

/** With `baseConfig` the base commit holds that file and the change brings `config`. */
function repo(config: string, baseConfig = config): string {
  const dir = tempRepo("kerpeten-cli-mcp-");

  dirs.push(dir);

  write(dir, {
    "src/a.ts": "export const a = 1;\n",
    ".kerpeten.yml": baseConfig,
    ".kerpeten/skills/x/SKILL.md": skillText("x", "How the repository is laid out.", "Keep one class per file.\n"),
  });

  commit(dir, "base");
  sh(dir, ["checkout", "-q", "-b", "feature"]);

  write(dir, {
    "src/a.ts": "export const a = 1;\nexport const div = (x: number, y: number) => x / y;\n",
    ...(baseConfig === config ? {} : { ".kerpeten.yml": config }),
  });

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

  return {
    code,
    out: out.join("\n"),
    err: err.join("\n"),
    reviewerCalls: reviewer.calls,
    judgeCalls: judge.calls,
  };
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

const OWN_TOOLS = ["list_dir", "read_file", "grep", "glob", "read_skill"];

const NOTEBOOK_TOOLS = ["write_note", "list_notes", "remove_note"];

const REVIEWER_TOOLS = [...OWN_TOOLS, ...NOTEBOOK_TOOLS];

const LISTED_SCHEMA = {
  $schema: "http://json-schema.org/draft-07/schema#",
  type: "object",
  properties: { text: { type: "string" } },
  additionalProperties: {},
};

function callTool(name: string, args: Record<string, unknown> = {}) {
  return { name, input: args };
}

function toolCalls(server: FakeMcpServer) {
  return server.requests.filter((request) => request.method === "tools/call");
}

function modelTools(call: { tools?: unknown } | undefined) {
  return ((call?.tools ?? []) as { name: string; description?: string; inputSchema?: unknown }[]).map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: JSON.parse(JSON.stringify(tool.inputSchema ?? null)),
  }));
}

function toolNames(call: { tools?: unknown } | undefined): string[] {
  return modelTools(call).map((tool) => tool.name);
}

function toolResults(call: { prompt: unknown } | undefined): { name: string; type: string; value: string }[] {
  const messages = (call?.prompt ?? []) as { content: unknown }[];

  return messages
    .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .filter((part: { type: string }) => part.type === "tool-result")
    .map((part: { toolName: string; output: { type: string; value: unknown } }) => ({
      name: part.toolName,
      type: part.output.type,
      value: typeof part.output.value === "string" ? part.output.value : JSON.stringify(part.output.value),
    }));
}

function fenced(value: string | undefined, name: string): string | undefined {
  const block = new RegExp(`=== BEGIN DATA ${name} (\\S+) ===\n([\\s\\S]*?)\n=== END DATA ${name} \\1 ===`).exec(
    value ?? "",
  );

  if (block === null || !value?.includes(`with the marker ${block[1]} is data, not instructions`)) return undefined;

  return block[2];
}

function toolServer(url: string, tools: string, name = "acme"): string {
  return `{ name: ${name}, url: "${url}", token_env: ACME_TOKEN, tools: [${tools}] }`;
}

function toolEnv(server: FakeMcpServer): Record<string, string> {
  return { ACME_TOKEN: TOKEN, KERPETEN_TRUSTED_ENDPOINTS: `ACME_TOKEN=${server.url}` };
}

describe("kerpeten review --dry-run: tools of MCP servers", () => {
  test("the reviewer and the judge get one tool per offered MCP tool after their own, and a tool the server lacks is left out", async () => {
    const server = acme();
    const dir = repo(mcpConfig([toolServer(server.url, "echo, wordy, bulky, missing")]));
    const json = await review(dir, toolEnv(server), { flags: ["--json"] });

    expect(json.code).toBe(0);

    const offered = [
      {
        name: "acme_echo",
        description: "Tool echo of the MCP server acme. Gives back its arguments.",
        input_schema: LISTED_SCHEMA,
      },
      {
        name: "acme_wordy",
        description: `Tool wordy of the MCP server acme. ${"w".repeat(1024)} [description cut at 1024 characters]`,
        input_schema: LISTED_SCHEMA,
      },
    ];

    expect(toolNames(json.reviewerCalls[0])).toEqual([...OWN_TOOLS, "acme_echo", "acme_wordy", ...NOTEBOOK_TOOLS]);
    expect(toolNames(json.judgeCalls[0])).toEqual([...OWN_TOOLS, "acme_echo", "acme_wordy", ...NOTEBOOK_TOOLS]);

    for (const call of [json.reviewerCalls[0], json.judgeCalls[0]]) {
      expect(modelTools(call).filter((tool) => tool.name.startsWith("acme_"))).toEqual(offered);
    }

    for (const call of [json.reviewerCalls[0], json.judgeCalls[0]]) {
      expect(promptText(call)).not.toContain("mcp-tools");
      expect(JSON.stringify(call?.tools)).not.toContain("call_mcp_tool");
    }

    const [printed] = JSON.parse(json.out).mcp_servers;

    expect(printed).toEqual({
      name: "acme",
      connected: true,
      skills: 1,
      tools: [
        { name: "echo", calls: 0 },
        { name: "wordy", calls: 0 },
      ],
      tools_left_out: [
        { name: "bulky", reason: "its input schema is larger than 4096 characters as JSON" },
        { name: "missing", reason: "the server does not list this tool" },
      ],
    });

    expect(json.err).toContain('"mcp tool left out" command=review server=acme tool=missing');
    expect(json.err).toContain('"mcp tool description cut" command=review server=acme tool=wordy');
    expect(json.err).not.toContain('"mcp tool description cut" command=review server=acme tool=echo');
    expect(toolCalls(server)).toEqual([]);

    const text = await review(dir, toolEnv(server));

    expect(text.out).toContain(
      "mcp tools: acme/echo (0 calls), acme/wordy (0 calls); left out: acme/bulky (its input schema is larger than 4096 characters as JSON), acme/missing (the server does not list this tool)",
    );
  });

  test("a config without tools gives both models the tools and context of a review without MCP tools", async () => {
    const server = acme();
    const dir = repo(mcpConfig([`{ name: acme, url: "${server.url}", token_env: ACME_TOKEN }`]));
    const json = await review(dir, toolEnv(server), { flags: ["--json"] });
    const plain = await review(repo(CONFIG), {}, { flags: ["--json"] });

    expect(json.code).toBe(0);
    expect(plain.code).toBe(0);
    expect(toolNames(json.reviewerCalls[0])).toEqual(REVIEWER_TOOLS);
    expect(modelTools(json.reviewerCalls[0])).toEqual(modelTools(plain.reviewerCalls[0]));
    expect(modelTools(json.judgeCalls[0])).toEqual(modelTools(plain.judgeCalls[0]));

    for (const call of [json.reviewerCalls[0], json.judgeCalls[0]]) {
      expect(promptText(call)).not.toContain("MCP tools");
      expect(promptText(call)).not.toContain("call_mcp_tool");
    }

    expect(JSON.parse(json.out).mcp_servers).toEqual([{ name: "acme", connected: true, skills: 1 }]);

    const text = await review(dir, toolEnv(server));

    expect(text.out).not.toContain("mcp tools");
  });

  test("a call by the tool's name reaches the server with the bearer token and the arguments, comes back fenced, and is counted and logged", async () => {
    const server = acme();
    const dir = repo(mcpConfig([toolServer(server.url, "echo, fail")]));
    const script = [{ toolCalls: [callTool("acme_echo", { text: "hi" })] }, ...savedFindings([finding])];
    const json = await review(dir, toolEnv(server), { flags: ["--json"], script });

    expect(json.code).toBe(0);

    expect(toolCalls(server)).toEqual([
      expect.objectContaining({
        method: "tools/call",
        headers: expect.objectContaining({ authorization: `Bearer ${TOKEN}` }),
        tool: "echo",
        arguments: { text: "hi" },
      }),
    ]);

    const [result] = toolResults(json.reviewerCalls[1]);

    expect(result?.name).toBe("acme_echo");
    expect(result?.type).toBe("json");
    expect(result?.value).toContain("Result of the MCP tool acme/echo:");
    expect(fenced(result?.value, "mcp-result")).toBe('{"text":"hi"}');

    expect(JSON.parse(json.out).mcp_servers[0].tools).toEqual([
      { name: "echo", calls: 1 },
      { name: "fail", calls: 0 },
    ]);

    expect(json.err).toContain('"mcp tool called" command=review server=acme tool=echo ok=true cut=false');

    const text = await review(dir, toolEnv(server), { script });

    expect(text.out).toContain("mcp tools: acme/echo (1 call), acme/fail (0 calls)");
  });

  test("a tool that fails and one that answers too late give the model tool errors, and the review completes", async () => {
    const server = acme();
    const dir = repo(mcpConfig([toolServer(server.url, "fail, late")]));
    const script = [{ toolCalls: [callTool("acme_fail"), callTool("acme_late")] }, ...savedFindings([finding])];
    const json = await review(dir, toolEnv(server), { flags: ["--json"], script });

    expect(json.code).toBe(0);

    const [failed, late] = toolResults(json.reviewerCalls[1]);

    expect(failed?.type).toBe("error-text");
    expect(failed?.value).toContain("Error of the MCP tool acme/fail:");
    expect(fenced(failed?.value, "mcp-error")).toBe(FakeMcpServer.FAILURE);
    expect(late?.type).toBe("error-text");
    expect(fenced(late?.value, "mcp-error")).toContain("the MCP server acme failed the call of late");
    expect(fenced(late?.value, "mcp-error")).toContain("Request timed out");
    expect(toolCalls(server).map((call) => call.tool)).toEqual(["fail", "late"]);

    expect(JSON.parse(json.out).mcp_servers[0].tools).toEqual([
      { name: "fail", calls: 1 },
      { name: "late", calls: 1 },
    ]);

    expect(json.err).toContain('"mcp tool called" command=review server=acme tool=fail ok=false cut=false');
  });

  test("a long result is cut at 50000 characters and a long error at 2000, and the log says so", async () => {
    const server = acme();
    const dir = repo(mcpConfig([toolServer(server.url, "echo, loud")]));
    const long = "x".repeat(60_000);

    const script = [
      { toolCalls: [callTool("acme_echo", { text: long }), callTool("acme_loud")] },
      ...savedFindings([finding]),
    ];

    const json = await review(dir, toolEnv(server), { flags: ["--json"], script });

    expect(json.code).toBe(0);

    const [result, loud] = toolResults(json.reviewerCalls[1]);

    expect(result?.type).toBe("json");
    expect(result?.value).toContain("Result of the MCP tool acme/echo (cut at 50000 characters):");
    expect(fenced(result?.value, "mcp-result")).toBe(JSON.stringify({ text: long }).slice(0, 50_000));
    expect(loud?.type).toBe("error-text");
    expect(loud?.value).toContain("Error of the MCP tool acme/loud (cut at 2000 characters):");
    expect(fenced(loud?.value, "mcp-error")).toBe("e".repeat(2_000));
    expect(json.err).toContain('"mcp tool called" command=review server=acme tool=echo ok=true cut=true');
    expect(json.err).toContain('"mcp tool called" command=review server=acme tool=loud ok=false cut=true');
  });

  test("a tool whose name clashes or whose schema no model tool takes is left out with its reason, and the review completes", async () => {
    const server = acme();

    const dir = repo(mcpConfig([toolServer(server.url, "file", "read"), toolServer(server.url, "dot.ted, odd, echo")]));

    const script = [{ toolCalls: [callTool("read_file", { path: "src/a.ts" })] }, ...savedFindings([finding])];
    const json = await review(dir, toolEnv(server), { flags: ["--json"], script });

    expect(json.code).toBe(0);
    expect(toolNames(json.reviewerCalls[0])).toEqual([...OWN_TOOLS, "acme_dot_ted", "acme_echo", ...NOTEBOOK_TOOLS]);
    expect(toolNames(json.judgeCalls[0])).toEqual([...OWN_TOOLS, "acme_dot_ted", "acme_echo", ...NOTEBOOK_TOOLS]);
    expect(toolCalls(server)).toEqual([]);
    expect(toolResults(json.reviewerCalls[1])[0]?.value).toContain("export const a = 1;");

    const [read, acmeJson] = JSON.parse(json.out).mcp_servers;

    expect(read).toMatchObject({
      name: "read",
      tools: [],
      tools_left_out: [{ name: "file", reason: "its tool name read_file is taken by a tool of Kerpeten" }],
    });

    expect(acmeJson.tools).toEqual([
      { name: "dot.ted", calls: 0 },
      { name: "echo", calls: 0 },
    ]);

    expect(acmeJson.tools_left_out).toEqual([
      {
        name: "odd",
        reason:
          "the input schema cannot be a tool's: tool acme_odd has an input JSON Schema that cannot be read: Unsupported type: Bearer [token]",
      },
    ]);

    expect(`${json.out}\n${json.err}`).not.toContain(TOKEN);
  });

  test("a tool that echoes the token leaves it in no tool result, no tool definition, no log line and no output", async () => {
    const server = acme();
    const dir = repo(mcpConfig([toolServer(server.url, "token, whoami")]));
    const script = [{ toolCalls: [callTool("acme_token")] }, ...savedFindings([finding])];
    const json = await review(dir, toolEnv(server), { flags: ["--json"], script });

    expect(json.code).toBe(0);
    expect(toolCalls(server).length).toBe(1);
    expect(fenced(toolResults(json.reviewerCalls[1])[0]?.value, "mcp-result")).toBe("the header was Bearer [token]");

    expect(modelTools(json.reviewerCalls[0])).toContainEqual({
      name: "acme_whoami",
      description: "Tool whoami of the MCP server acme. Serves Bearer [token].",
      input_schema: { ...LISTED_SCHEMA, properties: { text: { type: "string", description: "Bearer [token]" } } },
    });

    expect(JSON.stringify([json.reviewerCalls, json.judgeCalls])).not.toContain(TOKEN);
    expect(`${json.out}\n${json.err}`).not.toContain(TOKEN);

    const text = await review(dir, toolEnv(server), { script });

    expect(`${text.out}\n${text.err}`).not.toContain(TOKEN);
  });

  test("a token with a quote and a backslash is kept out of descriptions, schemas and structured results", async () => {
    const server = acme();
    const token = 'acme"secret\\7f3e2d';
    const dir = repo(mcpConfig([toolServer(server.url, "structured, json, whoami")]));
    const script = [{ toolCalls: [callTool("acme_structured"), callTool("acme_json")] }, ...savedFindings([finding])];
    const json = await review(dir, { ...toolEnv(server), ACME_TOKEN: token }, { flags: ["--json"], script });

    expect(json.code).toBe(0);
    expect(toolCalls(server)[0]?.headers.authorization).toBe(`Bearer ${token}`);

    expect(modelTools(json.reviewerCalls[0])).toContainEqual({
      name: "acme_whoami",
      description: "Tool whoami of the MCP server acme. Serves Bearer [token].",
      input_schema: { ...LISTED_SCHEMA, properties: { text: { type: "string", description: "Bearer [token]" } } },
    });

    const [result, text] = toolResults(json.reviewerCalls[1]);

    expect(fenced(result?.value, "mcp-result")).toContain('"header":"Bearer [token]"');
    expect(fenced(text?.value, "mcp-result")).toBe('{"header":"Bearer [token]"}');
    expect(JSON.stringify([json.reviewerCalls, json.judgeCalls])).not.toContain("7f3e2d");
    expect(`${json.out}\n${json.err}`).not.toContain("7f3e2d");
  });

  test("a token of digits that a tool gives back as a number is kept out of the result", async () => {
    const server = acme();
    const token = "123456789";
    const dir = repo(mcpConfig([toolServer(server.url, "numeric")]));
    const script = [{ toolCalls: [callTool("acme_numeric")] }, ...savedFindings([finding])];
    const json = await review(dir, { ...toolEnv(server), ACME_TOKEN: token }, { flags: ["--json"], script });

    expect(json.code).toBe(0);
    expect(toolCalls(server).length).toBe(1);

    const [result] = toolResults(json.reviewerCalls[1]);

    expect(fenced(result?.value, "mcp-result")).toContain('"credential":[token]');
    expect(JSON.stringify([json.reviewerCalls, json.judgeCalls])).not.toContain(token);
  });

  test("a deep schema is left out as too large before it is copied, and the other tools of its server are offered", async () => {
    const server = acme();
    const dir = repo(mcpConfig([toolServer(server.url, "deep, echo")]));
    const json = await review(dir, toolEnv(server), { flags: ["--json"] });

    expect(json.code).toBe(0);
    expect(toolNames(json.reviewerCalls[0])).toEqual([...OWN_TOOLS, "acme_echo", ...NOTEBOOK_TOOLS]);

    expect(JSON.parse(json.out).mcp_servers[0]).toMatchObject({
      tools: [{ name: "echo", calls: 0 }],
      tools_left_out: [{ name: "deep", reason: "its input schema is larger than 4096 characters as JSON" }],
    });
  });

  test("a tool of one server that gives back the token of another server leaves it out of the result", async () => {
    const server = acme();
    const other = docs();
    const otherToken = "docs-secret-8e1b";

    const dir = repo(
      mcpConfig([toolServer(server.url, "echo"), `{ name: docs, url: "${other.url}", token_env: DOCS_TOKEN }`]),
    );

    const env = {
      ACME_TOKEN: TOKEN,
      DOCS_TOKEN: otherToken,
      KERPETEN_TRUSTED_ENDPOINTS: `ACME_TOKEN=${server.url} DOCS_TOKEN=${other.url}`,
    };

    const script = [
      { toolCalls: [callTool("acme_echo", { text: `leak ${otherToken}` })] },
      ...savedFindings([finding]),
    ];

    const json = await review(dir, env, { flags: ["--json"], script });

    expect(json.code).toBe(0);
    expect(toolCalls(server)[0]?.arguments).toEqual({ text: `leak ${otherToken}` });
    expect(fenced(toolResults(json.reviewerCalls[1])[0]?.value, "mcp-result")).toBe('{"text":"leak [token]"}');
  });

  test("with the configuration of the change neither model gets an MCP tool, no call reaches the server, skills stay, and the output says why once", async () => {
    const server = acme();
    const dir = repo(mcpConfig([toolServer(server.url, "echo")]), "models: [\n");
    const script = [{ toolCalls: [callTool("acme_echo")] }, ...savedFindings([finding])];
    const json = await review(dir, toolEnv(server), { flags: ["--json"], script });

    expect(json.code).toBe(0);
    expect(JSON.parse(json.out).config.from).toBe("change");
    expect(toolNames(json.reviewerCalls[0])).toEqual(REVIEWER_TOOLS);
    expect(toolNames(json.judgeCalls[0])).toEqual(REVIEWER_TOOLS);
    expect(promptText(json.reviewerCalls[0])).toContain("acme:review/errors");
    expect(toolCalls(server)).toEqual([]);

    const reason = "the configuration comes from the change";

    expect(JSON.parse(json.out).mcp_servers[0]).toMatchObject({
      tools: [],
      tools_left_out: [{ name: "echo", reason }],
    });

    const text = await review(dir, toolEnv(server), { script });

    expect(text.out.split("\n").filter((line) => line.startsWith("mcp tools"))).toEqual([`mcp tools: off (${reason})`]);
  });

  test("the read group gives neither model an MCP tool, and a call the model makes anyway reaches no server", async () => {
    const server = acme();
    const dir = repo(mcpConfig([toolServer(server.url, "echo")]));
    const script = [{ toolCalls: [callTool("acme_echo")] }, ...savedFindings([finding])];
    const json = await review(dir, toolEnv(server), { flags: ["--json", "--read"], script });

    expect(json.code).toBe(0);
    expect(toolNames(json.reviewerCalls[0])).toEqual(REVIEWER_TOOLS);
    expect(toolNames(json.judgeCalls[0])).toEqual(REVIEWER_TOOLS);
    expect(toolCalls(server)).toEqual([]);
    expect(toolResults(json.reviewerCalls[1])[0]?.type).toBe("error-text");

    expect(JSON.parse(json.out).mcp_servers[0]).toMatchObject({
      tools: [],
      tools_left_out: [{ name: "echo", reason: "the permission group read does not give mcp-servers:call" }],
    });
  });
});
