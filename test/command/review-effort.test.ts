import { afterEach, describe, expect, test } from "bun:test";
import { realpathSync, rmSync } from "node:fs";
import { AiSdkAdapter, type AiSdkSettings } from "@kerpetensh/harness-kit/ai-sdk";
import { runKerpeten } from "../../src/app/app-utils.ts";
import { ConfigLoader } from "../../src/capability/config/ConfigLoader.ts";
import { commit, sh, tempRepo, write } from "../capability/git/git-utils.ts";
import { mockReviewer, savedFindings } from "../test-utils.ts";
import { good } from "../workflow/review/review-utils.ts";

const ANSWER = savedFindings([]);

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function repo(config: string): string {
  const dir = tempRepo("kerpeten-effort-");

  dirs.push(dir);
  write(dir, { "src/a.ts": "export const a = 1;\n", ".kerpeten.yml": config });
  commit(dir, "base");
  sh(dir, ["checkout", "-q", "-b", "feature"]);
  write(dir, { "src/a.ts": "export const a = 2;\n" });
  commit(dir, "change");

  return dir;
}

async function review(config: string) {
  const created: AiSdkSettings[] = [];
  const err: string[] = [];
  const dir = repo(config);

  const code = await runKerpeten(
    {
      io: { out: () => {}, err: (line) => err.push(line) },
      env: { OPENAI_API_KEY: "test-key", PATH: process.env.PATH ?? "" },
      cwd: dir,
      now: () => 0,
      createClient: (settings) => {
        created.push(settings);

        return mockReviewer(ANSWER).client;
      },
    },
    ["review", "--dry-run", "--base", "main", "--json"],
  );

  return { code, created, err: err.map((line) => line.replaceAll(realpathSync(dir), "<repo>")) };
}

describe("models.<role>.effort", () => {
  test("Haiku 5.5 max reaches the Anthropic Messages request", async () => {
    const requests: unknown[] = [];

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        requests.push(await request.json());

        return Response.json({
          id: "msg_test",
          type: "message",
          role: "assistant",
          model: "claude-haiku-5-5",
          content: [
            {
              type: "tool_use",
              id: "toolu_1",
              name: "write_note",
              input: {
                key: "finding-1",
                value: {
                  verdict: "verified",
                  impact: "broken",
                  trigger: "normal",
                  fix_effort: "easy",
                  origin: "introduced",
                  rationale: "The value changed.",
                  evidence: [{ location: "src/a.ts:1" }],
                },
              },
            },
          ],
          stop_reason: "tool_use",
          stop_sequence: null,
          usage: { input_tokens: 100, output_tokens: 20 },
        });
      },
    });

    try {
      const dir = repo(
        "models:\n  reviewer: { provider: anthropic, model: claude-opus-5-5, effort: medium }\n  judge: { provider: anthropic, model: claude-haiku-5-5, effort: max, context_window: 200000 }\n",
      );

      const err: string[] = [];
      const reviewer = mockReviewer(savedFindings([{ ...good, file: "src/a.ts", start_line: 1, end_line: 1 }]));

      const code = await runKerpeten(
        {
          cwd: dir,
          env: { ANTHROPIC_API_KEY: "fake", PATH: process.env.PATH ?? "" },
          io: { out: () => {}, err: (line) => err.push(line) },
          createClient: (settings) =>
            settings.model === "claude-opus-5-5"
              ? reviewer.client
              : AiSdkAdapter.fromSettings({
                  ...settings,
                  baseUrl: `http://127.0.0.1:${server.port}/v1`,
                  maxOutputTokens: 4096,
                  maxRetries: 0,
                }),
        },
        ["review", "--dry-run", "--base", "main", "--json"],
      );

      expect(code, err.join("\n")).toBe(0);
      expect(requests).toMatchObject([{ model: "claude-haiku-5-5", output_config: { effort: "max" } }]);
    } finally {
      await server.stop(true);
    }
  });

  test.each(["claude-haiku-4-5", "claude-opus-5-5"])("the max exception does not extend to %s", (model) => {
    const parsed = new ConfigLoader().parse(
      `models:\n  reviewer: { provider: anthropic, model: claude-opus-5-5 }\n  judge: { provider: anthropic, model: ${model}, effort: max }\n`,
    );

    expect(parsed.ok).toBe(false);
  });

  test("the reviewer and judge efforts reach their model settings", async () => {
    for (const effort of ["low", "medium", "high"] as const) {
      const result = await review(
        `models:\n  reviewer: { provider: openai, model: m, effort: ${effort} }\n  judge: { provider: openai, model: m, effort: high }\n`,
      );

      expect(result.code).toBe(0);
      expect(result.created.map((settings) => settings.effort)).toEqual([effort, "high"]);
    }
  });

  test("without effort the model settings carry no effort key", async () => {
    const result = await review(
      "models:\n  reviewer: { provider: openai, model: m }\n  judge: { provider: openai, model: m }\n",
    );

    expect(result.code).toBe(0);
    expect(result.created.map((settings) => Object.hasOwn(settings, "effort"))).toEqual([false, false]);
  });

  test("the judge accepts an effort too", () => {
    const result = new ConfigLoader().parse(
      "models:\n  reviewer: { provider: openrouter, model: m }\n  judge: { provider: anthropic, model: m, effort: low }\n",
    );

    expect(result.ok && result.config.models.judge.effort).toBe("low");
  });

  test("an effort outside low, medium and high is a configuration error", async () => {
    const result = await review(
      "models:\n  reviewer: { provider: openai, model: m, effort: max }\n  judge: { provider: openai, model: m, effort: 3 }\n",
    );

    expect(result.code).toBe(2);
    expect(result.created).toEqual([]);

    expect(result.err.filter((line) => line.includes("/effort"))).toEqual([
      'kerpeten review: invalid configuration: <repo>/.kerpeten.yml: /models/reviewer/effort: Invalid option: expected one of "low"|"medium"|"high"',
      'kerpeten review: invalid configuration: <repo>/.kerpeten.yml: /models/judge/effort: Invalid option: expected one of "low"|"medium"|"high"',
      expect.stringMatching(
        /^kerpeten review: invalid configuration: [0-9a-f]{40}:\.kerpeten\.yml: \/models\/reviewer\/effort: Invalid option/,
      ),
      expect.stringMatching(
        /^kerpeten review: invalid configuration: [0-9a-f]{40}:\.kerpeten\.yml: \/models\/judge\/effort: Invalid option/,
      ),
    ]);
  });
});
