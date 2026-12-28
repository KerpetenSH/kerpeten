import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pkg from "../../package.json" with { type: "json" };
import { buildBinary, hostTarget } from "../../scripts/build/build-utils.ts";
import { Targets } from "../../scripts/build/Targets.ts";
import type { Target } from "../../scripts/build/types/build.ts";
import { FakeModelServer } from "../capability/telemetry/FakeModelServer.ts";
import { OtlpReceiver } from "../capability/telemetry/OtlpReceiver.ts";
import { reviewEnv, runProcess, spanTree, twoPartRepo } from "../capability/telemetry/telemetry-utils.ts";

const root = join(import.meta.dir, "..", "..");

const SDK_LINE = "self-check: model SDK round trip passed: tool call, tool result and structured output";
const host = hostTarget();
const native = Targets.is(host);

describe.skipIf(!native)(`compiled ${host} binary`, () => {
  let dir: string;
  let binary: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "kerpeten-binary-"));
    binary = join(dir, "kerpeten");
    buildBinary(root, host as Target, binary);
  }, 120_000);

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test("passes self-check from a directory outside the repository", () => {
    const result = Bun.spawnSync([binary, "self-check"], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
    });

    expect(result.stderr.toString()).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.stdout.toString()).toMatch(/self-check: reviewer prompt normal-v1 embedded, sha256 [0-9a-f]{64}/);
    expect(result.stdout.toString()).toContain(SDK_LINE);
  });

  test("refuses review --dry-run outside a repository without calling a model", () => {
    const result = Bun.spawnSync([binary, "review", "--dry-run", "--base", "main"], {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH ?? "", GIT_CEILING_DIRECTORIES: dir },
    });

    expect(result.exitCode).toBe(2);
    expect(result.stderr.toString()).toContain("not inside a git work tree");
  });

  test("sends the trace, the metrics and the logs of a review to a collector", async () => {
    const finding = {
      file: "src/a.ts",
      start_line: 1,
      end_line: 1,
      category: "bug",
      title: "Wrong value",
      body: "a is 2",
      fix: "Set it to 1.",
      evidence: [{ location: "src/a.ts:1" }],
    };

    const models = new FakeModelServer([finding]).start();
    const receiver = new OtlpReceiver().start();
    const repo = twoPartRepo(models.url);

    try {
      const result = await runProcess(
        [binary, "review", "--dry-run", "--base", "main"],
        repo,
        reviewEnv(models.url, {
          KERPETEN_TELEMETRY: "otlp",
          OTEL_EXPORTER_OTLP_ENDPOINT: receiver.url,
          OTEL_LOGS_EXPORTER: "otlp",
        }),
      );

      expect(result.code).toBe(0);
      expect(result.err).not.toContain("telemetry");

      expect(spanTree(receiver.spans, (span) => span.name).filter((line) => /^ {4}\S|^\S/.test(line))).toEqual([
        "kerpeten review",
        "    invoke_agent reviewer",
        "    invoke_agent reviewer",
        "    invoke_agent judge",
        "    invoke_agent publication_audit",
      ]);

      expect(receiver.spans.filter((span) => span.name.startsWith("chat ")).length).toBe(6);
      expect(receiver.points.length).toBeGreaterThan(0);
      expect(receiver.logs.length).toBeGreaterThan(0);
    } finally {
      await receiver.stop();
      await models.stop();

      rmSync(repo, { recursive: true, force: true });
    }
  });

  test("reports its version and refuses bad arguments with exit 2", () => {
    const version = Bun.spawnSync([binary, "--version"], { cwd: dir, stdout: "pipe" });

    expect(version.stdout.toString().trim()).toBe(pkg.version);

    expect(
      Bun.spawnSync([binary, "review", "--all", "--read"], { cwd: dir, stdout: "pipe", stderr: "pipe" }).exitCode,
    ).toBe(2);
  });

  test("does not autoload .env from the working directory", () => {
    const repo = join(dir, "dotenv-repo");

    mkdirSync(repo);

    const git = (args: string[]) => {
      const ran = Bun.spawnSync(["git", ...args], { cwd: repo, stdout: "pipe", stderr: "pipe" });

      if (ran.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${ran.stderr.toString()}`);
    };

    git(["init", "-b", "main"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "user.name", "Test"]);

    writeFileSync(
      join(repo, ".kerpeten.yml"),
      "models:\n  reviewer:\n    provider: openrouter\n    model: openai/gpt-4o-mini\n  judge:\n    provider: openrouter\n    model: openai/gpt-4o-mini\n",
    );

    writeFileSync(join(repo, ".gitignore"), ".env\n");
    writeFileSync(join(repo, "app.ts"), "export const a = 1;\n");
    git(["add", "."]);
    git(["commit", "-m", "base"]);
    git(["checkout", "-b", "feat"]);
    writeFileSync(join(repo, "app.ts"), "export const a = 2;\n");
    git(["add", "app.ts"]);
    git(["commit", "-m", "change"]);
    writeFileSync(join(repo, ".env"), "OPENROUTER_API_KEY=from-dotenv\n");

    const result = Bun.spawnSync([binary, "review", "--dry-run", "--base", "main"], {
      cwd: repo,
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH ?? "" },
    });

    expect(result.exitCode).toBe(2);
    expect(result.stderr.toString()).toContain("OPENROUTER_API_KEY");
  });
});
