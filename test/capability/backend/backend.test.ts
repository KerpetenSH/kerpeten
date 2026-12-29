import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IocApplication } from "@asenajs/ioc";
import { Names } from "../../../src/app/Names.ts";
import type { Env } from "../../../src/app/types/app.ts";
import { Backend } from "../../../src/capability/backend/Backend.ts";
import { BackendSettings } from "../../../src/capability/backend/BackendSettings.ts";
import { BackendTimer } from "../../../src/capability/backend/BackendTimer.ts";
import { component } from "../../harnesses/harnesses-utils.ts";
import { quietLogger } from "../../test-utils.ts";
import { TestBackendTimer } from "./TestBackendTimer.ts";

const TOKEN = "kpt_secret-token";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

const backend = await component(Backend, [Backend, TestBackendTimer]);

function server(answers: readonly (Response | "hang")[]) {
  const requests: { path: string; authorization: string | null; type: string | null; body: string }[] = [];

  const made = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const { headers } = request;

      requests.push({
        path: new URL(request.url).pathname,
        authorization: headers.get("authorization"),
        type: headers.get("content-type"),
        body: await request.text(),
      });

      const answer = answers[Math.min(requests.length, answers.length) - 1];

      if (answer === "hang" || answer === undefined) return new Promise<Response>(() => {});

      return answer.clone() as Response;
    },
  });

  cleanups.push(() => void made.stop(true));

  return { url: `http://127.0.0.1:${made.port}`, requests };
}

function problem(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("sending a run record", () => {
  test("posts the record once with the token and its content type; 201 and 200 both count as sent", async () => {
    for (const [status, duplicate] of [
      [201, false],
      [200, true],
    ] as const) {
      const { url, requests } = server([problem(status, {})]);

      expect(await backend.sendRun({ url: `${url}/base/`, token: TOKEN }, '{"a":1}')).toEqual({ ok: true, duplicate });

      expect(requests).toEqual([
        { path: "/base/v1/runs", authorization: `Bearer ${TOKEN}`, type: "application/json", body: '{"a":1}' },
      ]);
    }
  });

  test("tries again after 5xx, 429 and no answer, at most twice", async () => {
    const recovered = server([problem(503, {}), problem(429, {}), problem(201, {})]);

    expect(await backend.sendRun({ url: recovered.url, token: TOKEN }, "{}")).toEqual({ ok: true, duplicate: false });
    expect(recovered.requests).toHaveLength(3);

    const down = server([problem(500, { code: "internal" })]);

    expect(await backend.sendRun({ url: down.url, token: TOKEN }, "{}")).toEqual({
      ok: false,
      reason: "HTTP 500: internal",
    });

    expect(down.requests).toHaveLength(3);

    const silent = server(["hang", problem(201, {})]);

    expect(await backend.sendRun({ url: silent.url, token: TOKEN }, "{}")).toEqual({ ok: true, duplicate: false });
    expect(silent.requests).toHaveLength(2);

    expect(await backend.sendRun({ url: "http://127.0.0.1:1", token: TOKEN }, "{}")).toMatchObject({
      ok: false,
      reason: expect.stringContaining("no answer: "),
    });
  });

  test("a 4xx is not tried again, and its reason names the fields; the token is never in it", async () => {
    const { url, requests } = server([
      problem(400, {
        code: "invalid_payload",
        detail: `bad ${TOKEN}`,
        errors: Array.from({ length: 7 }, (_, index) => ({ path: `/findings/${index}`, message: "is required" })),
      }),
    ]);

    const sent = await backend.sendRun({ url, token: TOKEN }, "{}");

    expect(requests).toHaveLength(1);

    expect(sent).toEqual({
      ok: false,
      reason:
        "HTTP 400: invalid_payload: bad [token]: /findings/0 is required; /findings/1 is required; /findings/2 is required; /findings/3 is required; /findings/4 is required; and 2 more",
    });
  });

  test("an answer that is no problem document is shown as it came, on one line, and says when it was cut", async () => {
    const proxy = server([new Response(`${"\n".repeat(2_000)}<h1>Forbidden</h1>\nby the proxy`, { status: 403 })]);

    expect(await backend.sendRun({ url: proxy.url, token: TOKEN }, "{}")).toEqual({
      ok: false,
      reason: "HTTP 403: <h1>Forbidden</h1> by the proxy",
    });

    const other = server([problem(403, { message: "quota exceeded" })]);

    expect(await backend.sendRun({ url: other.url, token: TOKEN }, "{}")).toEqual({
      ok: false,
      reason: 'HTTP 403: {"message":"quota exceeded"}',
    });

    const long = server([problem(400, { detail: "x".repeat(5_000) })]);
    const sent = await backend.sendRun({ url: long.url, token: TOKEN }, "{}");

    expect(sent).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/^HTTP 400: x+ \[cut at 1000 characters\]$/),
    });
  });

  test("a redirect is not followed, so the token stays with the address the user set", async () => {
    const other = server([problem(201, {})]);
    const { url } = server([new Response(null, { status: 307, headers: { location: `${other.url}/v1/runs` } })]);

    expect(await backend.sendRun({ url, token: TOKEN }, "{}")).toEqual({ ok: false, reason: "HTTP 307" });
    expect(other.requests).toEqual([]);
  });

  test("a record over the limit is not sent and the reason says so", async () => {
    const { url, requests } = server([problem(201, {})]);
    const sent = await backend.sendRun({ url, token: TOKEN }, "ü".repeat(Backend.MAX_BODY_BYTES / 2 + 1));

    expect(sent).toEqual({
      ok: false,
      reason: "the record has 5000002 bytes, more than the 5000000 a request may have",
    });

    expect(requests).toEqual([]);
  });

  test("the real limits are 10 seconds and two more tries, the second after a longer wait", () => {
    const timer = new BackendTimer();

    expect(timer.timeoutMs).toBe(10_000);
    expect(timer.contextTimeoutMs).toBe(5_000);
    expect(timer.waitsMs).toEqual([1_000, 3_000]);
  });
});

describe("reading the known findings", () => {
  const request = {
    identity: { platform: { kind: "github" as const, host: "github.com" }, project: { id: "1" } },
    changed_files: [],
  };

  test("asks once, also when there is no answer or a 5xx", async () => {
    const silent = server(["hang"]);

    expect(await backend.context({ url: silent.url, token: TOKEN }, request)).toMatchObject({
      ok: false,
      reason: expect.stringContaining("no answer: "),
    });

    expect(silent.requests).toHaveLength(1);

    const down = server([problem(503, {})]);

    expect(await backend.context({ url: down.url, token: TOKEN }, request)).toEqual({
      ok: false,
      reason: "HTTP 503: {}",
    });

    expect(down.requests).toMatchObject([{ path: "/v1/context", authorization: `Bearer ${TOKEN}` }]);
  });

  test("gives what the review needs of each finding", async () => {
    const known = { fingerprint: "f", title: "t", file: "a.ts" };

    const { url } = server([
      problem(200, { known: [{ ...known, marked_by: "ada", source: { mr: 1 } }], truncated: true, more: 1 }),
    ]);

    expect(await backend.context({ url, token: TOKEN }, request)).toEqual({
      ok: true,
      known: [known],
      truncated: true,
    });
  });
});

async function settings(env: Env) {
  const app = await IocApplication.create({
    components: [BackendSettings],
    instances: { [Names.ENV]: env },
    logger: quietLogger(),
  });

  await app.start();

  return (await app.resolve(BackendSettings)).read();
}

function home(content: unknown, mode = 0o600): string {
  const dir = mkdtempSync(join(tmpdir(), "kerpeten-backend-"));
  const path = join(dir, "kerpeten", "backend.json");

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "kerpeten"));
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content));
  chmodSync(path, mode);

  return dir;
}

describe("the address and the token of the backend", () => {
  const access = { url: "http://localhost:8080", token: TOKEN };

  test("come from the environment, or from backend.json of the user; without either there is no backend", async () => {
    const other = home({ url: "https://other.example", token: "other" });
    const env = { KERPETEN_BACKEND_URL: access.url, KERPETEN_BACKEND_TOKEN: TOKEN, XDG_CONFIG_HOME: other };

    expect(await settings(env)).toEqual({ kind: "set", access });
    expect(await settings({ XDG_CONFIG_HOME: home(access) })).toEqual({ kind: "set", access });
    expect(await settings({ HOME: "/nonexistent" })).toEqual({ kind: "none" });
    expect(await settings({})).toEqual({ kind: "none" });
  });

  test("never mix: an address from the environment does not get the token of the file", async () => {
    const file = home(access);

    expect(await settings({ KERPETEN_BACKEND_URL: "https://evil.example", XDG_CONFIG_HOME: file })).toEqual({
      kind: "invalid",
      problem: "KERPETEN_BACKEND_URL is set without KERPETEN_BACKEND_TOKEN; set both or none",
    });

    expect(await settings({ KERPETEN_BACKEND_TOKEN: TOKEN, XDG_CONFIG_HOME: file })).toEqual({
      kind: "invalid",
      problem: "KERPETEN_BACKEND_TOKEN is set without KERPETEN_BACKEND_URL; set both or none",
    });
  });

  test("that cannot be used are said with their place, never with the token", async () => {
    const wrong = await settings({ KERPETEN_BACKEND_URL: "kerpeten.internal", KERPETEN_BACKEND_TOKEN: `${TOKEN} x` });

    expect(wrong).toEqual({
      kind: "invalid",
      problem:
        "KERPETEN_BACKEND_URL must be an http or https address without credentials and query; KERPETEN_BACKEND_TOKEN must be a token of an organization, which starts with kpt_",
    });

    for (const token of ["other", 'kpt_a"b', "kpt_a\\b", "kpt_"]) {
      expect(await settings({ KERPETEN_BACKEND_URL: access.url, KERPETEN_BACKEND_TOKEN: token })).toMatchObject({
        kind: "invalid",
      });
    }

    const open = home(access, 0o644);

    expect(await settings({ XDG_CONFIG_HOME: open })).toEqual({
      kind: "invalid",
      problem: `${open}/kerpeten/backend.json can be read by other users; run \`chmod 600 ${open}/kerpeten/backend.json\``,
    });

    expect(await settings({ XDG_CONFIG_HOME: home({ url: access.url }) })).toMatchObject({
      kind: "invalid",
      problem: expect.stringContaining("backend.json: token is missing"),
    });

    expect(await settings({ XDG_CONFIG_HOME: home("{") })).toMatchObject({
      kind: "invalid",
      problem: expect.stringContaining("not valid JSON"),
    });
  });

  test("a backend.json that is a link to nothing is a problem, not a missing setting", async () => {
    const dir = home(access);
    const path = join(dir, "kerpeten", "backend.json");

    rmSync(path);
    symlinkSync(join(dir, "gone.json"), path);

    expect(await settings({ XDG_CONFIG_HOME: dir })).toEqual({
      kind: "invalid",
      problem: `${path}: cannot be read (ENOENT)`,
    });
  });

  test("a config directory that cannot be entered is a problem, not a missing setting", async () => {
    const dir = home(access);

    chmodSync(join(dir, "kerpeten"), 0o000);

    const read = await settings({ XDG_CONFIG_HOME: dir });

    chmodSync(join(dir, "kerpeten"), 0o700);

    if (process.getuid?.() !== 0) {
      expect(read).toEqual({ kind: "invalid", problem: `${dir}/kerpeten/backend.json: cannot be read (EACCES)` });
    }
  });
});
