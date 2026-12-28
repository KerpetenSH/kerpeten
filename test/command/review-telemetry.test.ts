import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "@kerpetensh/harness-kit";
import { trace } from "@opentelemetry/api";
import { runKerpeten } from "../../src/app/app-utils.ts";
import type { CaptureGroup } from "../../src/capability/telemetry/types/telemetry.ts";
import { commit, sh, tempRepo, write } from "../capability/git/git-utils.ts";
import { FakeMcpServer } from "../capability/mcp/FakeMcpServer.ts";
import { fakeCli, fakeGitHub, GITHUB_ORIGIN, pullJson } from "../capability/platform/platform-utils.ts";
import type { FakeGitHubRules } from "../capability/platform/types/fake-github.ts";
import { KeptTelemetry } from "../capability/telemetry/KeptTelemetry.ts";
import { spanTree } from "../capability/telemetry/telemetry-utils.ts";
import type { ReceivedSpan } from "../capability/telemetry/types/otlp.ts";
import { mockClient, savedFindings, saveFinding, submittedVerdict } from "../test-utils.ts";

const KEY = "sk-MARKERKEY-0123456789";

const ON = {
  KERPETEN_TELEMETRY: "otlp",
  OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:1",
  OTEL_LOGS_EXPORTER: "otlp",
};

const HEADER = "MARKERHEADER-0123456789";

const CONFIG = `models:
  reviewer: { provider: anthropic, model: m-reviewer, effort: high }
  judge: { provider: anthropic, model: m-judge }
`;

const NOTHING_HELD = { text: JSON.stringify({ hold: [] }) };

const NOTHING_MERGED = { text: JSON.stringify({ groups: [] }) };

const labels = {
  impact: "broken_core",
  trigger: "normal",
  fix_effort: "easy",
  verdict: "verified",
  origin: "introduced",
  rationale: "nothing checks it",
  evidence: [{ location: "src/a.ts:2" }],
};

const dirs: string[] = [];

const servers: FakeMcpServer[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });

  for (const server of servers.splice(0)) await server.stop();
});

function finding(file: string, line: number, title = `${file} ${line}`) {
  return {
    file,
    start_line: line,
    end_line: line,
    category: "bug",
    title,
    body: "MARKERBODY",
    fix: "MARKERFIX",
    evidence: [{ location: `${file}:${line}` }],
  };
}

function repo(
  extraConfig = "",
  files: Readonly<Record<string, string>> = { "src/a.ts": "const a = 1;\nconst b = 2;\n" },
) {
  const dir = tempRepo("kerpeten-cli-telemetry-");

  dirs.push(dir);
  sh(dir, ["remote", "add", "origin", GITHUB_ORIGIN]);
  write(dir, { ".kerpeten.yml": `${CONFIG}${extraConfig}`, "src/old.ts": `MARKERRESULT MARKERARGUMENT ${KEY}\n` });

  const base = commit(dir, "base");

  sh(dir, ["checkout", "-q", "-b", "feature"]);
  write(dir, files);

  return { dir, base, head: commit(dir, "MARKERMESSAGE") };
}

async function review(
  cwd: string,
  options: {
    readonly argv?: readonly string[];
    readonly env?: Readonly<Record<string, string>>;
    readonly reviewer?: Parameters<typeof mockClient>[0];
    readonly judge?: Parameters<typeof mockClient>[0];
    readonly guide?: Parameters<typeof mockClient>[0];
    readonly extra?: readonly Parameters<typeof mockClient>[0][];
    readonly now?: () => number;
  } = {},
) {
  const kept = new KeptTelemetry();
  const out: string[] = [];
  const err: string[] = [];
  const reviewer = mockClient(options.reviewer ?? [...savedFindings([finding("src/a.ts", 1)]), NOTHING_HELD]);
  const judge = mockClient(options.judge ?? submittedVerdict(labels));
  const others = options.extra ?? [options.guide ?? []];
  const clients = [reviewer.client, judge.client, ...others.map((script) => mockClient(script).client)];
  let created = 0;

  const code = await runKerpeten(
    {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: { PATH: process.env.PATH ?? "", ANTHROPIC_API_KEY: KEY, ...ON, ...options.env },
      cwd,
      now: options.now ?? (() => 0),
      createClient: () => clients[created++] ?? reviewer.client,
      createExporters: async () => kept,
    },
    options.argv ?? ["review", "--dry-run", "--base", "main"],
  );

  return { code, out: out.join("\n"), err: err.join("\n"), kept };
}

function names(spans: readonly ReceivedSpan[]): string[] {
  return spanTree(spans, (span) => {
    const type = span.attributes["error.type"];

    return type === undefined ? span.name : `${span.name} !${type}`;
  });
}

function root({ spans }: KeptTelemetry): ReceivedSpan {
  const roots = spans.filter((span) => span.parentId === "");

  expect(roots.map((span) => span.name)).toEqual(["kerpeten review"]);

  return roots[0] as ReceivedSpan;
}

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kerpeten-cli-telemetry-bin-"));

  dirs.push(dir);

  return dir;
}

function github(head: string, base: string, rules?: FakeGitHubRules): Record<string, string> {
  const bin = tempDir();

  fakeGitHub(bin, { pull: pullJson({ headSha: head, baseSha: base }), ...(rules === undefined ? {} : { rules }) });
  fakeCli(bin, "glab", {});

  return { PATH: `${bin}:${process.env.PATH ?? ""}` };
}

describe("extra reviews", () => {
  const EXTRA = "extra_reviews:\n  performance: { prompt: MARKERPROMPT }\n  tenants: { prompt: MARKERPROMPT }\n";

  const verdict = (value: string) => ({ verdict: value, rationale: "MARKERRATIONALE", evidence: labels.evidence });

  const options = {
    reviewer: [{ text: "done" }],
    judge: [],
    extra: [
      [...savedFindings([finding("src/a.ts", 1)]), ...savedFindings([finding("src/a.ts", 2)])],
      [...submittedVerdict(verdict("valid")), ...submittedVerdict(verdict("not_valid"), 2)],
    ],
  };

  test("have stages of their own, and every session and finding names its review", async () => {
    const { code, kept } = await review(repo(EXTRA).dir, options);

    expect(code).toBe(ExitCode.OK);

    expect(names(kept.spans)).toEqual([
      "kerpeten review",
      "  review.reviewer",
      "    invoke_agent reviewer",
      "      chat mock-model",
      "  review.extra_reviewer",
      "    invoke_agent reviewer",
      "      chat mock-model",
      "      execute_tool write_note",
      "      chat mock-model",
      "  review.extra_reviewer",
      "    invoke_agent reviewer",
      "      chat mock-model",
      "      execute_tool write_note",
      "      chat mock-model",
      "  review.extra_judge",
      "    invoke_agent judge",
      "      judge.finding",
      "        chat mock-model",
      "        execute_tool write_note",
      "      judge.finding",
      "        chat mock-model",
      "        execute_tool write_note",
      "  finding",
      "  finding",
    ]);

    const named = (name: string) =>
      kept.spans.filter((span) => span.name === name).map((span) => span.attributes["kerpeten.extra_review.name"]);

    expect(named("review.extra_reviewer")).toEqual(["performance", "tenants"]);
    expect(named("invoke_agent reviewer")).toEqual([undefined, "performance", "tenants"]);
    expect(named("judge.finding")).toEqual(["performance", "tenants"]);
    expect(named("finding")).toEqual(["performance", "tenants"]);

    const stage = kept.spans.find((span) => span.name === "review.extra_judge");

    expect(stage?.attributes["kerpeten.extra_review.names"]).toEqual(["performance", "tenants"]);

    const counted = kept.points.filter((point) => point.metric === "kerpeten.review.findings");

    expect(counted.map((point) => point.attributes)).toEqual([
      {
        "kerpeten.extra_review.name": "performance",
        "kerpeten.finding.category": "bug",
        "kerpeten.finding.priority": "none",
        "kerpeten.finding.action": "inline",
      },
      {
        "kerpeten.extra_review.name": "tenants",
        "kerpeten.finding.category": "bug",
        "kerpeten.finding.priority": "none",
        "kerpeten.finding.action": "stored",
      },
    ]);
  });

  test.each([
    ["", false],
    ["tools,findings,paths", false],
    ["prompts", true],
  ])("send the prompt of the user with the groups %p: %p", async (groups, sent) => {
    const { kept } = await review(repo(EXTRA).dir, { ...options, env: { KERPETEN_TELEMETRY_CAPTURE: groups } });

    expect(JSON.stringify([kept.spans, kept.points, kept.lines]).includes("MARKERPROMPT")).toBe(sent);
  });
});

describe("the trace of a review", () => {
  test("a dry run with several findings gives every stage, agent, model call and tool call its place", async () => {
    const first = finding("src/a.ts", 1);
    const second = finding("src/a.ts", 2);

    const { code, kept } = await review(repo().dir, {
      reviewer: [
        { toolCalls: [{ name: "grep", input: { pattern: "const" } }, saveFinding(first), saveFinding(second)] },
        { text: "done" },
        NOTHING_HELD,
      ],
      judge: [NOTHING_MERGED, ...submittedVerdict(labels), ...submittedVerdict({ ...labels, impact: "degraded" }, 2)],
    });

    expect(code).toBe(ExitCode.OK);

    expect(names(kept.spans)).toEqual([
      "kerpeten review",
      "  review.reviewer",
      "    invoke_agent reviewer",
      "      chat mock-model",
      "      execute_tool grep",
      "      execute_tool write_note",
      "      execute_tool write_note",
      "      chat mock-model",
      "  review.consolidate",
      "    invoke_agent consolidator",
      "      chat mock-model",
      "  review.judge",
      "    invoke_agent judge",
      "      judge.finding",
      "        chat mock-model",
      "        execute_tool write_note",
      "      judge.finding",
      "        chat mock-model",
      "        execute_tool write_note",
      "  review.audit",
      "    invoke_agent publication_audit",
      "      chat mock-model",
      "  finding",
      "  finding",
    ]);

    expect(new Set(kept.spans.map((span) => span.traceId)).size).toBe(1);
    expect(new Set(kept.spans.map((span) => span.scope))).toEqual(new Set(["kerpeten"]));

    expect(root(kept).attributes).toMatchObject({
      "kerpeten.review.mode": "local-branch",
      "kerpeten.review.scope": "full",
      "kerpeten.review.outcome": "success",
      "kerpeten.review.findings": 2,
      "kerpeten.reviewer.provider": "anthropic",
      "kerpeten.reviewer.model": "m-reviewer",
      "kerpeten.reviewer.effort": "high",
      "kerpeten.prompt.version": "normal-v1",
      "kerpeten.config.hash": expect.stringMatching(/^[0-9a-f]{64}$/),
      "kerpeten.usage.input_tokens": 600,
      "process.exit.code": 0,
    });

    expect(root(kept).status).toBe(0);

    expect(kept.spans.find((span) => span.name === "invoke_agent reviewer")?.attributes).toEqual({
      "gen_ai.operation.name": "invoke_agent",
      "gen_ai.agent.name": "reviewer",
      "gen_ai.request.model": "mock-model",
      "gen_ai.usage.input_tokens": 200,
      "gen_ai.usage.output_tokens": 20,
      "kerpeten.prompt.version": "normal-v1",
      "kerpeten.part.number": 1,
      "kerpeten.part.count": 1,
      "kerpeten.agent.steps": 2,
      "kerpeten.agent.tool_calls": 1,
      "kerpeten.agent.compactions": 0,
    });

    expect(
      kept.spans.filter((span) => span.name === "finding").map((span) => span.attributes["kerpeten.finding.impact"]),
    ).toEqual(["broken_core", "degraded"]);
  });

  test("one session that reviews two parts gives each part a span with its own calls and tokens", async () => {
    const filler = `// ${"x".repeat(96)}\n`.repeat(3000);

    const { dir } = repo("limits: { max_reviewer_parallel: 1 }\n", { "src/a.ts": filler, "src/b.ts": filler });

    const { kept } = await review(dir, {
      reviewer: [
        { toolCalls: [{ name: "grep", input: { pattern: "const" } }] },
        { text: "part one is done" },
        { text: "part two is done" },
      ],
    });

    expect(names(kept.spans).slice(0, 9)).toEqual([
      "kerpeten review",
      "  review.reviewer",
      "    invoke_agent reviewer",
      "      reviewer.part",
      "        chat mock-model",
      "        execute_tool grep",
      "        chat mock-model",
      "      reviewer.part",
      "        chat mock-model",
    ]);

    const [first, second] = kept.spans
      .filter((span) => span.name === "reviewer.part")
      .sort((one, other) => one.start - other.start);

    const session = kept.spans.find((span) => span.name === "invoke_agent reviewer");

    expect(first?.attributes).toMatchObject({ "kerpeten.part.number": 1, "gen_ai.usage.input_tokens": 200 });
    expect(second?.attributes).toMatchObject({ "kerpeten.part.number": 2, "gen_ai.usage.input_tokens": 100 });
    expect(session?.attributes).toMatchObject({ "kerpeten.part.count": 2, "gen_ai.usage.input_tokens": 300 });

    const milliseconds = (nanoseconds = 0) => Math.floor(nanoseconds / 1e6);

    expect(milliseconds(first?.end)).toBeLessThanOrEqual(milliseconds(second?.start) + 1);
  });

  test("the parts of an extra review carry its name in a shared session", async () => {
    const filler = `// ${"x".repeat(96)}\n`.repeat(3000);

    const { dir } = repo(
      "limits: { max_reviewer_parallel: 1 }\nextra_reviews: { performance: { prompt: Look for loops. } }\n",
      { "src/a.ts": filler, "src/b.ts": filler },
    );

    const done = { text: "done" };
    const { kept } = await review(dir, { reviewer: [done, done, NOTHING_HELD], judge: [], extra: [[done, done], []] });
    const parts = kept.spans.filter((span) => span.name === "reviewer.part");

    expect(parts.map((span) => span.attributes["kerpeten.extra_review.name"])).toEqual([
      undefined,
      undefined,
      "performance",
      "performance",
    ]);
  });

  test("two parts reviewed at the same time, and findings judged at the same time, keep their calls apart", async () => {
    const filler = `// ${"x".repeat(96)}\n`.repeat(700);

    const { dir } = repo("limits: { max_reviewer_parallel: 2, max_judge_parallel: 2 }\n", {
      "src/a.ts": filler,
      "src/b.ts": filler,
    });

    const { kept } = await review(dir, {
      reviewer: [
        { toolCalls: [saveFinding(finding("src/a.ts", 1))] },
        { toolCalls: [saveFinding(finding("src/b.ts", 1))] },
        { text: "done" },
        { text: "done" },
        NOTHING_HELD,
      ],
      judge: [NOTHING_MERGED, ...submittedVerdict(labels), ...submittedVerdict(labels)],
    });

    const agents = kept.spans.filter((span) => /^invoke_agent (reviewer|judge)$/.test(span.name));

    expect(agents.map((span) => span.name).sort()).toEqual([
      "invoke_agent judge",
      "invoke_agent judge",
      "invoke_agent reviewer",
      "invoke_agent reviewer",
    ]);

    const reviewers = agents.filter((span) => span.name === "invoke_agent reviewer");

    expect(reviewers.map((span) => span.attributes["kerpeten.part.number"]).sort()).toEqual([1, 2]);
    expect(reviewers[1]?.start).toBeLessThan(reviewers[0]?.end ?? 0);

    for (const agent of agents) {
      const below = kept.spans.filter((span) => span.parentId === agent.spanId).map((span) => span.name);

      expect(below.sort()).toEqual(
        agent.name === "invoke_agent reviewer"
          ? ["chat mock-model", "chat mock-model", "execute_tool write_note"]
          : ["chat mock-model", "execute_tool write_note"],
      );
    }
  });

  test("a model call that fails ends its span with a bounded type, and the review with its outcome", async () => {
    const { code, kept } = await review(repo().dir, { reviewer: [{ error: new TypeError("MARKERERROR") }] });

    expect(code).toBe(ExitCode.FAILED);

    expect(names(kept.spans)).toEqual([
      "kerpeten review !failed",
      "  review.reviewer !model_error",
      "    invoke_agent reviewer !model_error",
      "      chat mock-model !TypeError",
    ]);

    expect(kept.spans.map((span) => span.status)).toEqual([2, 2, 2, 2]);
    expect(root(kept).attributes["kerpeten.review.outcome"]).toBe("failed");
    expect(JSON.stringify([kept.spans, kept.points, kept.lines])).not.toContain("MARKERERROR");

    expect(kept.points.find((point) => point.metric === "gen_ai.client.inference.duration")?.attributes).toEqual({
      "gen_ai.agent.name": "reviewer",
      "gen_ai.operation.name": "chat",
      "gen_ai.provider.name": "mock",
      "gen_ai.request.model": "mock-model",
      "error.type": "TypeError",
    });

    expect(kept.points.filter((point) => /tokens$/.test(point.metric))).toEqual([]);

    expect(
      kept.spans.find((span) => span.name === "invoke_agent reviewer")?.attributes[
        "kerpeten.agent.calls_without_usage"
      ],
    ).toBe(1);
  });

  test("a denied call, a failed one and one the model got wrong each have a span that ends as an error", async () => {
    const read = { name: "read_file", input: { path: "src/old.ts" } };

    const { kept } = await review(repo().dir, {
      reviewer: [
        { toolCalls: [read] },
        { toolCalls: [read] },
        { toolCalls: [{ name: "read_file", input: { path: "src/none.ts" } }] },
        {
          toolCalls: [
            { name: "grep", input: { patron: "x" } },
            { name: "MARKERNAME", input: {} },
          ],
        },
        { text: "done" },
      ],
    });

    expect(names(kept.spans).filter((line) => line.includes("execute_tool"))).toEqual([
      "      execute_tool read_file",
      "      execute_tool read_file !tool_error",
      "      execute_tool read_file !tool_error",
      "      execute_tool grep !invalid_tool_call",
      "      execute_tool _OTHER !invalid_tool_call",
    ]);

    expect(JSON.stringify([kept.spans, kept.points, kept.lines])).not.toContain("MARKERNAME");
  });

  test("a review that ran out of time is partial, on the agent and on the root", async () => {
    let time = 0;

    const { code, kept } = await review(repo().dir, {
      now: () => {
        time += 60_000;

        return time;
      },
      reviewer: Array.from({ length: 60 }, () => ({ toolCalls: [{ name: "list_dir", input: { path: "src" } }] })),
    });

    expect(code).toBe(ExitCode.OK);

    expect(root(kept).attributes).toMatchObject({
      "kerpeten.review.outcome": "partial",
      "kerpeten.review.partial_reason": "time_budget",
    });

    const agent = kept.spans.find((span) => span.name === "invoke_agent reviewer");

    expect(agent?.attributes["kerpeten.agent.partial_reason"]).toBe("time_budget");
    expect(agent?.status).toBe(0);
  });

  test("a pull request names itself, and its comments are a stage", async () => {
    const { dir, base, head } = repo();
    const { code, kept } = await review(dir, { argv: ["review", "--mr", "12"], env: github(head, base) });

    expect(code).toBe(ExitCode.OK);

    expect(root(kept).attributes).toMatchObject({
      "kerpeten.review.mode": "merge-request",
      "kerpeten.review.dry_run": false,
      "vcs.provider.name": "github",
      "vcs.owner.name": "Acme",
      "vcs.repository.name": "Shop",
      "vcs.change.id": "12",
      "vcs.ref.head.revision": head,
    });

    expect(names(kept.spans)).toContain("  review.comments");
  });

  test("the reading guide is a stage with an agent of its own", async () => {
    const { dir, base, head } = repo("guide: { enabled: true }\n");

    const guide = {
      summary: "Changes a constant.",
      stages: [{ name: "constant", status: "changed" }],
      stops: [{ title: "The constant", files: ["src/a.ts"], check: "Its value.", depth: "normal" }],
    };

    const { code, kept } = await review(dir, {
      argv: ["review", "--mr", "12"],
      env: github(head, base),
      guide: [{ toolCalls: [{ name: "write_note", input: { key: "guide", value: guide } }] }],
    });

    const lines = names(kept.spans);
    const at = lines.indexOf("  review.guide");

    expect(code).toBe(ExitCode.OK);

    expect(lines.slice(at, at + 5)).toEqual([
      "  review.guide",
      "    invoke_agent guide",
      "      chat mock-model",
      "      execute_tool write_note",
      "  review.comments",
    ]);

    expect(root(kept).attributes["kerpeten.guide.model"]).toBe("m-reviewer");
  });

  test("a comment that could not be written is the outcome of the review", async () => {
    const { dir, base, head } = repo();

    const { code, kept } = await review(dir, {
      argv: ["review", "--mr", "12"],
      env: github(head, base, { summary: { exitCode: 1, stderr: "gh: HTTP 500" } }),
    });

    expect(code).toBe(ExitCode.FAILED);
    expect(names(kept.spans)[0]).toBe("kerpeten review !comments_not_written");
    expect(names(kept.spans)).toContain("  review.comments !comments_not_written");
    expect(root(kept).attributes["kerpeten.review.outcome"]).toBe("comments_not_written");
  });

  test("a usage error and an error that ends the review end the root span too", async () => {
    const { dir, base } = repo();
    const usage = await review(dir, { env: { ANTHROPIC_API_KEY: "" } });

    expect(usage.code).toBe(ExitCode.USAGE);
    expect(names(usage.kept.spans)).toEqual(["kerpeten review !usage_error"]);
    expect(root(usage.kept).attributes["kerpeten.review.outcome"]).toBe("usage_error");
    expect(root(usage.kept).attributes["kerpeten.config.hash"]).toBeDefined();

    const moved = await review(dir, { argv: ["review", "--mr", "12"], env: github("f".repeat(40), base) });

    expect(moved.code).toBe(ExitCode.USAGE);
    expect(names(moved.kept.spans)).toEqual(["kerpeten review !ReviewInputError"]);

    const outside = await review(tempDir());

    expect(outside.code).toBe(ExitCode.USAGE);
    expect(names(outside.kept.spans)).toEqual(["kerpeten review !usage_error"]);
  });

  test("a call to an MCP server adds no span of its library, and no provider is registered for others", async () => {
    const server = new FakeMcpServer("skills", []).start();

    servers.push(server);

    const { dir } = repo(`mcp:\n  - { name: acme, url: "${server.url}", tools: [echo] }\n`);

    const { code, kept } = await review(dir, {
      env: { KERPETEN_TRUSTED_ENDPOINTS: `MCP=${server.url}` },
      reviewer: [{ toolCalls: [{ name: "acme_echo", input: { text: "hello" } }] }, { text: "done" }],
    });

    expect(code).toBe(ExitCode.OK);
    expect(server.requests.some((request) => request.tool === "echo")).toBe(true);
    expect(server.requests.some((request) => "traceparent" in request.headers)).toBe(false);

    expect(names(kept.spans)).toEqual([
      "kerpeten review",
      "  review.reviewer",
      "    invoke_agent reviewer",
      "      chat mock-model",
      "      execute_tool acme_echo",
      "      chat mock-model",
    ]);

    expect(new Set(kept.spans.map((span) => span.scope))).toEqual(new Set(["kerpeten"]));
    expect(trace.getTracer("other").startSpan("other").isRecording()).toBe(false);
  });
});

describe("the metrics of a review", () => {
  test("are counted since the last export and carry bounded attributes only", async () => {
    const { kept } = await review(repo().dir);

    expect(new Set(kept.points.map((point) => point.temporality))).toEqual(new Set([0]));

    const model = ["gen_ai.agent.name", "gen_ai.operation.name", "gen_ai.provider.name", "gen_ai.request.model"];

    expect(
      kept.points.map(({ metric, unit, count, attributes }) => [metric, unit, count, Object.keys(attributes).sort()]),
    ).toEqual([
      ["gen_ai.client.inference.duration", "s", 2, model],
      ["gen_ai.client.inference.duration", "s", 1, model],
      ["gen_ai.client.inference.duration", "s", 1, model],
      ["gen_ai.client.inference.operation.input_tokens", "{token}", 2, model],
      ["gen_ai.client.inference.operation.input_tokens", "{token}", 1, model],
      ["gen_ai.client.inference.operation.input_tokens", "{token}", 1, model],
      ["gen_ai.client.inference.operation.output_tokens", "{token}", 2, model],
      ["gen_ai.client.inference.operation.output_tokens", "{token}", 1, model],
      ["gen_ai.client.inference.operation.output_tokens", "{token}", 1, model],
      ["kerpeten.tool.duration", "s", 1, ["gen_ai.agent.name", "gen_ai.tool.name"]],
      ["kerpeten.tool.duration", "s", 1, ["gen_ai.agent.name", "gen_ai.tool.name"]],
      [
        "kerpeten.review.duration",
        "s",
        1,
        ["kerpeten.review.mode", "kerpeten.review.outcome", "kerpeten.review.scope"],
      ],
      [
        "kerpeten.review.findings",
        "{finding}",
        0,
        ["kerpeten.finding.action", "kerpeten.finding.category", "kerpeten.finding.priority"],
      ],
    ]);

    expect(kept.points.at(-1)).toMatchObject({
      value: 1,
      attributes: {
        "kerpeten.finding.action": "inline",
        "kerpeten.finding.category": "bug",
        "kerpeten.finding.priority": "P0",
      },
    });
  });

  test("are cumulative when the environment asks for it", async () => {
    const env = { OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE: "cumulative" };
    const { kept } = await review(repo().dir, { env });

    expect(new Set(kept.points.map((point) => point.temporality))).toEqual(new Set([1]));
  });
});

describe("the log records of a review", () => {
  test("are the lines on stderr, each with the span it was written in", async () => {
    const { kept, err } = await review(repo().dir);
    const written = err.split("\n").map((line) => /^\S+ ([A-Z]+) "((?:[^"\\]|\\.)*)"/.exec(line)?.slice(1, 3));

    expect(kept.lines.map((line) => [line.severity, line.body])).toEqual(written as [string, string][]);

    const agent = kept.spans.find((span) => span.name === "invoke_agent reviewer");
    const step = kept.lines.find((line) => line.body === "model step");

    expect(step?.spanId).toBe(agent?.spanId ?? "");
    expect(new Set(kept.lines.map((line) => line.traceId))).toEqual(new Set([agent?.traceId ?? ""]));
    expect(step?.attributes).toMatchObject({ "kerpeten.log.harness": "reviewer", "kerpeten.log.input_tokens": 100 });
  });
});

describe("what leaves the machine", () => {
  const MARKERS = [
    "MARKERMESSAGE",
    "MARKERCODE",
    "MARKERPATH",
    "MARKERARGUMENT",
    "MARKERRESULT",
    "MARKERTITLE",
    "MARKERBODY",
    "MARKERFIX",
    "MARKERERROR",
    "MARKERKEY",
    "MARKERHEADER",
  ];

  async function found(capture: readonly CaptureGroup[]): Promise<string[]> {
    const path = "src/MARKERPATH.ts";
    const { dir } = repo("", { [path]: "const MARKERCODE = 1;\n" });

    const { kept } = await review(dir, {
      env: {
        KERPETEN_TELEMETRY_CAPTURE: capture.join(","),
        OTEL_EXPORTER_OTLP_HEADERS: `authorization=Bearer%20${HEADER}`,
        KERPETEN_LOG_LEVEL: "debug",
      },
      reviewer: [
        {
          toolCalls: [
            { name: "grep", input: { pattern: "MARKERARGUMENT" } },
            { name: "read_file", input: { path: "src/old.ts" } },
            saveFinding(finding(path, 1, `MARKERTITLE ${KEY} ${HEADER}`)),
          ],
        },
        { text: "done" },
      ],
      judge: [{ error: new Error("MARKERERROR") }],
    });

    const sent = JSON.stringify([kept.spans, kept.points, kept.lines]);

    return MARKERS.filter((marker) => sent.includes(marker));
  }

  const FINDING = ["MARKERTITLE", "MARKERBODY", "MARKERFIX"];

  const WORK = ["MARKERPATH", "MARKERARGUMENT", "MARKERRESULT", ...FINDING];

  const cases: [readonly CaptureGroup[], readonly string[]][] = [
    [[], []],
    [["paths"], ["MARKERPATH"]],
    [["findings"], FINDING],
    [["tools"], WORK],
    [["prompts"], ["MARKERMESSAGE", "MARKERCODE", ...WORK]],
    [
      ["prompts", "tools", "findings", "paths"],
      ["MARKERMESSAGE", "MARKERCODE", ...WORK],
    ],
  ];

  for (const [groups, expected] of cases) {
    test(`with ${groups.length === 0 ? "no group" : groups.join(", ")} open is ${expected.length === 0 ? "no content" : expected.join(", ")}`, async () => {
      expect(await found(groups)).toEqual([...expected]);
    });
  }
});
