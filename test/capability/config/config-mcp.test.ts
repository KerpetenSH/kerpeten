import { describe, expect, test } from "bun:test";
import { ConfigLoader } from "../../../src/capability/config/ConfigLoader.ts";
import type { KerpetenConfig } from "../../../src/capability/config/types/config.ts";

const MODELS = `models:
  reviewer: { provider: anthropic, model: m-reviewer }
  judge: { provider: anthropic, model: m-judge }
`;

const ACME = '{ name: acme, url: "https://mcp.acme.internal/mcp", token_env: ACME_MCP_TOKEN }';

function ok(text: string): KerpetenConfig {
  const result = new ConfigLoader().parse(text);

  if (!result.ok) throw new Error(result.errors.join("\n"));

  return result.config;
}

function errors(text: string): string {
  const result = new ConfigLoader().parse(text);

  if (result.ok) throw new Error("expected the configuration to be refused");

  return result.errors.join("\n");
}

function servers(...entries: string[]): string {
  return `${MODELS}mcp:\n${entries.map((entry) => `  - ${entry}\n`).join("")}`;
}

describe("config: mcp", () => {
  test("is an empty list when left out", () => {
    expect(ok(MODELS).mcp).toEqual([]);
  });

  test("takes a list of servers, each with a name, a url and an optional token_env", () => {
    const config = ok(servers(ACME, '{ name: docs-2, url: "https://docs.acme.internal/mcp" }'));

    expect(config.mcp).toEqual([
      { name: "acme", url: "https://mcp.acme.internal/mcp", token_env: "ACME_MCP_TOKEN" },
      { name: "docs-2", url: "https://docs.acme.internal/mcp" },
    ]);
  });

  test("takes five servers, a name of 32 characters and plain http on this machine", () => {
    const five = Array.from({ length: 5 }, (_, index) => `{ name: s${index}, url: "https://s${index}.example/mcp" }`);

    expect(ok(servers(...five)).mcp.length).toBe(5);
    expect(ok(servers(`{ name: a${"b".repeat(31)}, url: "https://a.example" }`)).mcp[0]?.name.length).toBe(32);

    for (const url of ["http://localhost:8123/mcp", "http://127.0.0.1:8123/mcp", "http://[::1]:8123/mcp"]) {
      expect(ok(servers(`{ name: local, url: "${url}" }`)).mcp[0]?.url).toBe(url);
    }
  });

  const refused: [string, string, string][] = [
    [
      "six servers",
      servers(...Array.from({ length: 6 }, (_, index) => `{ name: s${index}, url: "https://s${index}.example/mcp" }`)),
      "/mcp: ",
    ],
    ["a server list that is no list", `${MODELS}mcp: { name: acme }\n`, "/mcp: "],
    ["a server without a name", servers('{ url: "https://a.example" }'), '/mcp/0: missing required key "name"'],
    ["a server without a url", servers("{ name: acme }"), '/mcp/0: missing required key "url"'],
    [
      "an unknown key of a server",
      servers('{ name: acme, url: "https://a.example", command: npx }'),
      'unknown key "command"',
    ],
    ["an upper-case name", servers('{ name: Acme, url: "https://a.example" }'), "/mcp/0/name: "],
    ["a name that starts with a digit", servers('{ name: 1acme, url: "https://a.example" }'), "/mcp/0/name: "],
    ["a name with an underscore", servers('{ name: a_b, url: "https://a.example" }'), "/mcp/0/name: "],
    ["a name of 33 characters", servers(`{ name: a${"b".repeat(32)}, url: "https://a.example" }`), "/mcp/0/name: "],
    [
      "the name repo",
      servers('{ name: repo, url: "https://a.example" }'),
      "/mcp/0/name: repo is the origin of the repository's skills; give the server another name",
    ],
    [
      "the name org",
      servers('{ name: org, url: "https://a.example" }'),
      "/mcp/0/name: org is the origin of the skills in the backend; give the server another name",
    ],
    [
      "a name two servers have",
      servers('{ name: acme, url: "https://a.example" }', '{ name: acme, url: "https://b.example" }'),
      "/mcp/1/name: two servers are named acme; a name is unique",
    ],
    ["a url without a scheme", servers("{ name: acme, url: mcp.acme.internal }"), "/mcp/0/url: "],
    ["an ftp url", servers('{ name: acme, url: "ftp://mcp.acme.internal" }'), "/mcp/0/url: "],
    [
      "a plain http url on another host",
      servers('{ name: acme, url: "http://mcp.acme.internal/mcp" }'),
      "/mcp/0/url: must be an https URL; plain http is allowed only for localhost, 127.0.0.1, [::1]",
    ],
    ["a url with user info", servers('{ name: acme, url: "https://u:p@mcp.acme.internal" }'), "/mcp/0/url: "],
    [
      "a url with a query",
      servers('{ name: acme, url: "https://mcp.acme.internal/mcp?key=secret" }'),
      "/mcp/0/url: must have no query and no fragment; a secret goes in the variable token_env names",
    ],
    [
      "a url with a fragment",
      servers('{ name: acme, url: "https://mcp.acme.internal/mcp#key" }'),
      "/mcp/0/url: must have no query and no fragment",
    ],
    [
      "a url with a comma",
      servers('{ name: acme, url: "https://mcp.acme.internal/a,b" }'),
      "/mcp/0/url: must have no comma; KERPETEN_TRUSTED_ENDPOINTS splits its entries on commas and whitespace, so such a url can never be trusted",
    ],
    ["a url with a space", servers('{ name: acme, url: "https://mcp.acme.internal/a b" }'), "/mcp/0/url: "],
    ["a lower-case token_env", servers(ACME.replace("ACME_MCP_TOKEN", "acme_token")), "/mcp/0/token_env: "],
    ["a token_env that is no _TOKEN", servers(ACME.replace("ACME_MCP_TOKEN", "ACME_KEY")), "/mcp/0/token_env: "],
    [
      "the GitHub token as token_env",
      servers(ACME.replace("ACME_MCP_TOKEN", "GITHUB_TOKEN")),
      "/mcp/0/token_env: must not name a CI, platform, runner or Kerpeten variable",
    ],
    ...["CI_JOB_TOKEN", "GITLAB_TOKEN", "GH_TOKEN", "KERPETEN_BACKEND_TOKEN", "ACTIONS_RUNTIME_TOKEN"].map(
      (name): [string, string, string] => [
        `${name} as token_env`,
        servers(ACME.replace("ACME_MCP_TOKEN", name)),
        "/mcp/0/token_env: must not name a CI, platform, runner or Kerpeten variable",
      ],
    ),
  ];

  for (const [name, text, expected] of refused) {
    test(`refuses ${name}`, () => {
      expect(errors(text)).toContain(expected);
    });
  }

  test("takes a list of tool names under a server, and a server without one has none", () => {
    const config = ok(
      servers(
        '{ name: acme, url: "https://a.example", tools: [search_docs, get-api.contract, A1] }',
        '{ name: docs, url: "https://b.example" }',
      ),
    );

    expect(config.mcp[0]?.tools).toEqual(["search_docs", "get-api.contract", "A1"]);
    expect(config.mcp[1]).not.toHaveProperty("tools");
  });

  test("takes 16 tools and a tool name of 64 characters", () => {
    const sixteen = Array.from({ length: 16 }, (_, index) => `t${index}`).join(", ");

    expect(ok(servers(`{ name: acme, url: "https://a.example", tools: [${sixteen}] }`)).mcp[0]?.tools?.length).toBe(16);

    expect(ok(servers(`{ name: acme, url: "https://a.example", tools: [${"t".repeat(64)}] }`)).mcp[0]?.tools).toEqual([
      "t".repeat(64),
    ]);
  });

  const refusedTools: [string, string, string][] = [
    ["17 tools", Array.from({ length: 17 }, (_, index) => `t${index}`).join(", "), "/mcp/0/tools: "],
    ["an empty tool name", '""', "/mcp/0/tools/0: "],
    ["a tool name of 65 characters", "t".repeat(65), "/mcp/0/tools/0: "],
    ["a tool name with a space", '"search docs"', "/mcp/0/tools/0: "],
    ["a tool name with a slash", "a/b", "/mcp/0/tools/0: "],
    ["a tool name with a colon", '"a:b"', "/mcp/0/tools/0: "],
    ["a tool name that is no text", "{ name: a }", "/mcp/0/tools/0: "],
    ["a duplicate tool name", "search, find, search", "/mcp/0/tools/2: the tool search is named twice"],
  ];

  for (const [name, list, expected] of refusedTools) {
    test(`refuses ${name}`, () => {
      expect(errors(servers(`{ name: acme, url: "https://a.example", tools: [${list}] }`))).toContain(expected);
    });
  }

  test("refuses tools that are no list", () => {
    expect(errors(servers('{ name: acme, url: "https://a.example", tools: search }'))).toContain("/mcp/0/tools: ");
  });

  test("changes the hash when a server is added", () => {
    const loader = new ConfigLoader();
    const without = loader.parse(MODELS);
    const empty = loader.parse(`${MODELS}mcp: []\n`);
    const added = loader.parse(servers(ACME));

    if (!without.ok || !empty.ok || !added.ok) throw new Error("expected every configuration to load");

    expect(empty.hash).toBe(without.hash);
    expect(added.hash).not.toBe(without.hash);
  });
});
