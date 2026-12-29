import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "@kerpetensh/harness-kit";
import { runKerpeten } from "../../src/app/app-utils.ts";
import { contractProblems } from "../workflow/run-record/run-record-utils.ts";

const RUN_ID = "01936f3e-7b1a-7cde-8f01-23456789abcd";

const RECORD = JSON.stringify({
  run_id: RUN_ID,
  identity: { platform: { kind: "github", host: "github.com" }, project: { id: "4242" }, mr: 12 },
  base_sha: "b".repeat(40),
  head_sha: "a".repeat(40),
  review_scope: "full",
  started_at: "2026-12-29T16:00:00.000Z",
  finished_at: "2026-12-29T16:01:00.000Z",
  duration_ms: 60_000,
  harness_version: "0.18.0",
  prompt_versions: { reviewer: "v20", judge: "v19" },
  config_hash: "c",
  models: { reviewer: { provider: "openai", model: "r" }, judge: { provider: "openai", model: "j" } },
  usage: [],
  partial: false,
  findings: [],
});

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function backend(status: number) {
  const bodies: string[] = [];

  const made = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      bodies.push(`${new URL(request.url).pathname} ${await request.text()}`);

      return Response.json({}, { status });
    },
  });

  cleanups.push(() => void made.stop(true));

  return { url: `http://127.0.0.1:${made.port}`, bodies };
}

async function send(text: string | undefined, url?: string) {
  const dir = mkdtempSync(join(tmpdir(), "kerpeten-send-run-"));
  const file = join(dir, "run.json");
  const out: string[] = [];
  const err: string[] = [];

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

  if (text !== undefined) writeFileSync(file, text);

  const env = url === undefined ? {} : { KERPETEN_BACKEND_URL: url, KERPETEN_BACKEND_TOKEN: "kpt_token" };

  const code = await runKerpeten(
    { io: { out: (line) => out.push(line), err: (line) => err.push(line) }, env: { HOME: dir, ...env } },
    ["send-run", "--file", file],
  );

  return { code, out, err, kept: text === undefined ? undefined : readFileSync(file, "utf8") };
}

test("a kept run record is sent as it is, and a second time is fine", async () => {
  expect(contractProblems(JSON.parse(RECORD))).toEqual([]);

  const first = backend(201);
  const sent = await send(RECORD, first.url);

  expect(sent).toEqual({ code: ExitCode.OK, out: [`run record ${RUN_ID} sent`], err: [], kept: RECORD });
  expect(first.bodies).toEqual([`/v1/runs ${RECORD}`]);
  expect((await send(RECORD, backend(200).url)).out).toEqual([`run record ${RUN_ID} was sent before`]);
});

test("a file that is no run record is a usage error before any request", async () => {
  const { url, bodies } = backend(201);

  for (const text of [undefined, "{", "[]", JSON.stringify({ run_id: "x" })]) {
    const result = await send(text, url);

    expect(result.code).toBe(ExitCode.USAGE);
    expect(result.err).toHaveLength(1);
  }

  expect(bodies).toEqual([]);
});

test("a backend that refuses it fails the command and leaves the file; no backend is a usage error", async () => {
  const refused = await send(RECORD, backend(400).url);

  expect(refused.code).toBe(ExitCode.FAILED);
  expect(refused.err).toEqual([expect.stringContaining(`the run record ${RUN_ID} was not sent: HTTP 400`)]);
  expect(refused.kept).toBe(RECORD);
  expect((await send(RECORD)).code).toBe(ExitCode.USAGE);
});
