import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CapabilityRegistry, type CapabilitySpec, ExitCode } from "@kerpetensh/harness-kit";
import { runKerpeten, startKerpeten } from "../../src/app/app-utils.ts";
import { KerpetenApp } from "../../src/app/KerpetenApp.ts";

const root = join(import.meta.dir, "..", "..");

async function registered(): Promise<readonly CapabilitySpec[]> {
  const { app } = await startKerpeten({ io: { out: () => {}, err: () => {} }, env: {} }, KerpetenApp.COMPONENTS);

  try {
    return (await app.resolve(CapabilityRegistry)).specs;
  } finally {
    await app.stop();
  }
}

describe("capabilities", () => {
  test("prints every capability with its permission and description, then the permission groups and the harnesses", async () => {
    const out: string[] = [];

    const code = await runKerpeten({ io: { out: (line) => out.push(line), err: () => {} }, env: {} }, ["capabilities"]);

    expect(code).toBe(ExitCode.OK);

    expect(out.filter((line) => !line.startsWith(" "))).toEqual([
      "answer-reader",
      "backend",
      "backend-settings",
      "backend-timer",
      "chatgpt-auth-file",
      "chatgpt-oauth",
      "chatgpt-sign-in",
      "ci-merge-request",
      "config-file",
      "config-file-writer (permission: config:write)",
      "context-pack-file",
      "extra-context-file",
      "git",
      "git-diff",
      "git-root",
      "github-closing",
      "github-comment-writer",
      "github-platform",
      "gitlab-closing",
      "gitlab-comment-writer",
      "gitlab-platform",
      "mcp-servers (permission: mcp-servers:read)",
      "mcp-tools (permission: mcp-servers:call)",
      "repo-jail (permission: repo:read)",
      "ripgrep (permission: repo:search)",
      "run-record-file",
      "search-timer (permission: repo:read)",
      "skills (permission: skills:read)",
      "telemetry",
      "",
      "permission groups",
      "",
      "harnesses",
    ]);

    expect(out.length).toBe((await registered()).length * 2 + 9);

    expect(out.slice(-9)).toEqual([
      "",
      "permission groups",
      "    all: every permission",
      "    read: repo:read, repo:search, skills:read, mcp-servers:read",
      "",
      "harnesses",
      "    guide: repo:read, repo:search",
      "    judge: repo:read, repo:search, skills:read, mcp-servers:read",
      "    reviewer: repo:read, repo:search, skills:read, mcp-servers:read",
    ]);

    const tools = out[out.indexOf("mcp-tools (permission: mcp-servers:call)") + 1];

    expect(tools).toContain("does whatever the server lets it do");
    expect(tools).toContain("Kerpeten cannot see whether it reads or writes");

    expect(out).toContain(
      "    Reads .kerpeten.yml, checks it against the schema, applies the defaults and hashes the result.",
    );
  });

  test("the repository capabilities, the skills, the MCP servers, their tools and the config file writer declare their permissions and the others declare none", async () => {
    const permissions = Object.fromEntries((await registered()).map((spec) => [spec.name, spec.permission]));

    expect(permissions).toEqual({
      "answer-reader": undefined,
      backend: undefined,
      "backend-settings": undefined,
      "backend-timer": undefined,
      "chatgpt-auth-file": undefined,
      "chatgpt-oauth": undefined,
      "chatgpt-sign-in": undefined,
      "ci-merge-request": undefined,
      "config-file": undefined,
      "config-file-writer": "config:write",
      "context-pack-file": undefined,
      "extra-context-file": undefined,
      git: undefined,
      "git-diff": undefined,
      "git-root": undefined,
      "github-closing": undefined,
      "github-comment-writer": undefined,
      "github-platform": undefined,
      "gitlab-closing": undefined,
      "gitlab-comment-writer": undefined,
      "gitlab-platform": undefined,
      "mcp-servers": "mcp-servers:read",
      "mcp-tools": "mcp-servers:call",
      "repo-jail": "repo:read",
      ripgrep: "repo:search",
      "run-record-file": undefined,
      "search-timer": "repo:read",
      skills: "skills:read",
      telemetry: undefined,
    });
  });

  test("the kit lists every class of the project marked with @Capability, from the container", async () => {
    const marked = [...new Bun.Glob("src/**/*.ts").scanSync({ cwd: root })].filter((path) =>
      /^@Capability\(/m.test(readFileSync(join(root, path), "utf8")),
    );

    expect(marked.length).toBe(29);
    expect((await registered()).length).toBe(marked.length);
  });
});
