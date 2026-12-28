import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { FakeModelServer } from "../capability/telemetry/FakeModelServer.ts";
import { OtlpReceiver } from "../capability/telemetry/OtlpReceiver.ts";
import { reviewEnv, runProcess, spanTree, twoPartRepo } from "../capability/telemetry/telemetry-utils.ts";

const root = join(import.meta.dir, "..", "..");

const CLI = [process.execPath, `--tsconfig-override=${join(root, "tsconfig.json")}`, join(root, "src/cli/main.ts")];

const REVIEW = [...CLI, "review", "--dry-run", "--base", "main"];

const HEADERS = "authorization=Bearer%20MARKERHEADER-0123,x-team=core";

function finding(file: string) {
  return {
    file,
    start_line: 1,
    end_line: 1,
    category: "bug",
    title: `MARKERFINDING ${file}`,
    body: "MARKERBODY",
    fix: "MARKERFIX",
    evidence: [{ location: `${file}:1` }],
  };
}

function withoutTimes(err: string): string[] {
  return err
    .split("\n")
    .filter((line) => !line.includes("telemetry not delivered"))
    .map((line) => line.replace(/^\S+Z /, "").replace(/ ms=\d+/, ""))
    .sort();
}

function warnings(err: string): string[] {
  return err.split("\n").filter((line) => line.includes("telemetry not delivered"));
}

describe("kerpeten review as a process, sending to an OTLP receiver", () => {
  let models: FakeModelServer;
  let dir: string;
  let plain: Awaited<ReturnType<typeof runProcess>>;

  beforeAll(async () => {
    models = new FakeModelServer([finding("src/a.ts"), finding("src/b.ts")]).start();
    dir = twoPartRepo(models.url, "limits: { max_judge_parallel: 2 }\n");
    plain = await runProcess(REVIEW, dir, reviewEnv(models.url));
  });

  afterAll(async () => {
    await models.stop();

    rmSync(dir, { recursive: true, force: true });
  });

  function review(url: string, extra: Readonly<Record<string, string>> = {}) {
    const telemetry = { KERPETEN_TELEMETRY: "otlp", OTEL_EXPORTER_OTLP_ENDPOINT: url, OTEL_LOGS_EXPORTER: "otlp" };

    return runProcess(REVIEW, dir, reviewEnv(models.url, { ...telemetry, ...extra }));
  }

  test("the decoded trace, metrics and logs are those of the review, and the output is that of a run without telemetry", async () => {
    const receiver = new OtlpReceiver().start();

    try {
      const result = await review(receiver.url, {
        OTEL_EXPORTER_OTLP_HEADERS: HEADERS,
        OTEL_RESOURCE_ATTRIBUTES: "team=core",
        OTEL_SERVICE_NAME: "reviews",
      });

      expect(plain.code).toBe(0);
      expect(result.code).toBe(0);
      expect(result.out).toBe(plain.out);
      expect(withoutTimes(result.err)).toEqual(withoutTimes(plain.err));
      expect(warnings(result.err)).toEqual([]);

      const agent = (name: string, calls: readonly string[]) => [
        `    invoke_agent ${name}`,
        ...calls.map((call) => `      ${call}`),
      ];

      const reviewed = ["chat fake-reviewer", "execute_tool grep", "execute_tool write_note", "chat fake-reviewer"];

      expect(spanTree(receiver.spans, (span) => span.name)).toEqual([
        "kerpeten review",
        "  review.reviewer",
        ...agent("reviewer", reviewed),
        ...agent("reviewer", reviewed),
        "  review.consolidate",
        ...agent("consolidator", ["chat fake-judge"]),
        "  review.judge",
        ...agent("judge", ["chat fake-judge", "execute_tool write_note"]),
        ...agent("judge", ["chat fake-judge", "execute_tool write_note"]),
        "  review.audit",
        ...agent("publication_audit", ["chat fake-reviewer"]),
        "  finding",
        "  finding",
      ]);

      expect(receiver.spans[0]?.resource).toMatchObject({ "service.name": "reviews", team: "core" });

      const chat = receiver.spans.find((span) => span.name === "chat fake-judge");

      expect(chat?.kind).toBe(3);

      expect(chat?.attributes).toMatchObject({
        "gen_ai.operation.name": "chat",
        "gen_ai.provider.name": "openai",
        "gen_ai.request.model": "fake-judge",
        "gen_ai.usage.input_tokens": 100,
        "gen_ai.usage.output_tokens": 10,
        "gen_ai.usage.cache_read.input_tokens": 40,
      });

      expect([...new Set(receiver.points.map((point) => point.metric))].sort()).toEqual([
        "gen_ai.client.inference.duration",
        "gen_ai.client.inference.operation.input_tokens",
        "gen_ai.client.inference.operation.output_tokens",
        "gen_ai.client.inference.usage.cache_read.input_tokens",
        "kerpeten.review.duration",
        "kerpeten.review.findings",
        "kerpeten.tool.duration",
      ]);

      expect(new Set(receiver.points.map((point) => point.temporality))).toEqual(new Set([1]));

      const ids = new Map(receiver.spans.map((span) => [span.spanId, span.traceId]));

      expect(receiver.logs.length).toBeGreaterThan(20);
      expect(receiver.logs.every((line) => ids.get(line.spanId) === line.traceId)).toBe(true);

      expect(new Set(receiver.requests.map((request) => request.path))).toEqual(
        new Set(["/v1/traces", "/v1/metrics", "/v1/logs"]),
      );

      for (const request of receiver.requests) {
        expect(request.headers).toMatchObject({
          authorization: "Bearer MARKERHEADER-0123",
          "content-type": "application/x-protobuf",
          "x-team": "core",
        });
      }

      expect(receiver.text).not.toContain("MARKER");
      expect(receiver.text).not.toContain("src/a.ts");
      expect(receiver.text).not.toContain(models.url);
      expect(receiver.text).not.toContain(dir);
    } finally {
      await receiver.stop();
    }
  });

  test("the text of a provider's error does not leave, and its status does", async () => {
    const receiver = new OtlpReceiver().start();
    const refusing = new FakeModelServer([finding("src/a.ts")], FakeModelServer.JUDGE).start();
    const other = twoPartRepo(refusing.url);

    try {
      const result = await runProcess(
        REVIEW,
        other,
        reviewEnv(refusing.url, {
          KERPETEN_TELEMETRY: "otlp",
          OTEL_EXPORTER_OTLP_ENDPOINT: receiver.url,
          OTEL_LOGS_EXPORTER: "otlp",
        }),
      );

      expect(result.err).toContain("MARKERERROR");
      expect(receiver.text).not.toContain("MARKER");

      expect(receiver.spans.find((span) => span.name === "chat fake-judge")).toMatchObject({
        status: 2,
        attributes: { "error.type": "401" },
      });
    } finally {
      await receiver.stop();
      await refusing.stop();

      rmSync(other, { recursive: true, force: true });
    }
  });

  test("a wrong setting stops the command with exit code 2 before anything is read or sent", async () => {
    const receiver = new OtlpReceiver().start();

    try {
      const result = await review(receiver.url, { KERPETEN_TELEMETRY_CAPTURE: "everything" });

      expect(result).toMatchObject({
        code: 2,
        out: "",
        err: 'kerpeten review: KERPETEN_TELEMETRY_CAPTURE names "everything", which it does not know; list any of prompts, tools, findings, paths, with commas between them\n',
      });

      expect(receiver.requests).toEqual([]);
    } finally {
      await receiver.stop();
    }
  });

  test("a collector that refuses the data changes only the log: one warning for each signal", async () => {
    const receiver = new OtlpReceiver("refuse").start();

    try {
      const result = await review(receiver.url, { OTEL_EXPORTER_OTLP_HEADERS: HEADERS });

      expect(result.code).toBe(0);
      expect(result.out).toBe(plain.out);
      expect(withoutTimes(result.err)).toEqual(withoutTimes(plain.err));

      expect(warnings(result.err).map((line) => line.replace(/^\S+Z /, ""))).toEqual(
        ["traces", "metrics", "logs"].map(
          (signal) => `WARN "telemetry not delivered in full" signal=${signal} reason="Internal Server Error (500)"`,
        ),
      );
    } finally {
      await receiver.stop();
    }
  });

  test("a collector that never answers holds the exit up for at most 5 seconds in total", async () => {
    const receiver = new OtlpReceiver("silent").start();

    try {
      const result = await review(receiver.url, { OTEL_EXPORTER_OTLP_TIMEOUT: "30000" });

      expect(result.code).toBe(0);
      expect(result.out).toBe(plain.out);
      expect(warnings(result.err).length).toBe(3);
      expect(warnings(result.err)[0]).toContain("the collector did not answer within 4.5 seconds");
      expect(result.ms - plain.ms).toBeLessThan(5000);
    } finally {
      await receiver.stop();
    }
  }, 20_000);

  test("an address where nothing listens is named as the reason and holds the exit up for at most 5 seconds", async () => {
    const receiver = new OtlpReceiver().start();
    const { url } = receiver;

    await receiver.stop();

    const result = await review(url);

    expect(result.code).toBe(0);
    expect(result.out).toBe(plain.out);
    expect(warnings(result.err).length).toBe(3);

    for (const line of warnings(result.err)) expect(line).toMatch(/connect|ECONNREFUSED/i);

    expect(result.ms - plain.ms).toBeLessThan(5000);
  }, 20_000);
});
