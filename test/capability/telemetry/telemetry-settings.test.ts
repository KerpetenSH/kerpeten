import { describe, expect, test } from "bun:test";
import { UsageError } from "@kerpetensh/harness-kit";
import { APICallError, RetryError } from "ai";
import pkg from "../../../package.json" with { type: "json" };
import { Capture } from "../../../src/capability/telemetry/Capture.ts";
import { errorType, logAttributes, telemetrySettings } from "../../../src/capability/telemetry/telemetry-utils.ts";
import type { CaptureGroup } from "../../../src/capability/telemetry/types/telemetry.ts";

const ENDPOINT = "https://collector.example.com:4318";

const ON = { KERPETEN_TELEMETRY: "otlp", OTEL_EXPORTER_OTLP_ENDPOINT: ENDPOINT };

function problem(env: Readonly<Record<string, string>>): string {
  try {
    telemetrySettings(env);
  } catch (error) {
    if (error instanceof UsageError) return error.message;

    throw error;
  }

  return "no error";
}

function capture(groups: readonly CaptureGroup[], secrets: readonly string[] = []): Capture {
  return new Capture({ capture: new Set(groups), secrets });
}

describe("telemetry settings", () => {
  test("nothing is sent unless KERPETEN_TELEMETRY is otlp, whatever OTEL_* says", () => {
    const wrong = { OTEL_EXPORTER_OTLP_ENDPOINT: "no address", OTEL_TRACES_EXPORTER: "console" };

    for (const value of ["", " ", "off", "OFF"]) {
      expect(telemetrySettings({ ...wrong, KERPETEN_TELEMETRY: value })).toBeUndefined();
    }

    expect(telemetrySettings(wrong)).toBeUndefined();
    expect(telemetrySettings({ ...wrong, KERPETEN_TELEMETRY: "otlp", OTEL_SDK_DISABLED: "true" })).toBeUndefined();

    expect(
      telemetrySettings({ KERPETEN_TELEMETRY: "otlp", OTEL_TRACES_EXPORTER: "none", OTEL_METRICS_EXPORTER: "none" }),
    ).toBeUndefined();
  });

  test("traces and metrics are on by default, logs are not, and nothing is captured", () => {
    expect(telemetrySettings(ON)).toEqual({
      resource: { "service.name": "kerpeten", "service.version": pkg.version },
      signals: {
        traces: { url: `${ENDPOINT}/v1/traces`, headers: {}, timeoutMs: 4000 },
        metrics: { url: `${ENDPOINT}/v1/metrics`, headers: {}, timeoutMs: 4000 },
      },
      temporality: "delta",
      capture: new Set(),
      secrets: [],
    });
  });

  test("a variable of one signal wins over the general one, and its endpoint is taken as it is", () => {
    const settings = telemetrySettings({
      ...ON,
      OTEL_EXPORTER_OTLP_ENDPOINT: `${ENDPOINT}/base/`,
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://logs.example.com/in",
      OTEL_LOGS_EXPORTER: "otlp",
      OTEL_METRICS_EXPORTER: "none",
      OTEL_EXPORTER_OTLP_PROTOCOL: "grpc",
      OTEL_EXPORTER_OTLP_TRACES_PROTOCOL: "http/protobuf",
      OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: "http/protobuf",
      OTEL_EXPORTER_OTLP_HEADERS: "x-team=core,Authorization=Bearer%20abc%2C1",
      OTEL_EXPORTER_OTLP_LOGS_HEADERS: "x-team=logs",
      OTEL_EXPORTER_OTLP_TIMEOUT: "9000",
      OTEL_EXPORTER_OTLP_LOGS_TIMEOUT: "250",
      OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE: "Cumulative",
      KERPETEN_TELEMETRY_CAPTURE: " paths, findings ,",
    });

    expect(settings?.signals).toEqual({
      traces: {
        url: `${ENDPOINT}/base/v1/traces`,
        headers: { "x-team": "core", Authorization: "Bearer abc,1" },
        timeoutMs: 9000,
      },
      logs: {
        url: "http://logs.example.com/in",
        headers: { "x-team": "logs", Authorization: "Bearer abc,1" },
        timeoutMs: 250,
      },
    });

    expect(settings?.temporality).toBe("cumulative");
    expect(settings?.capture).toEqual(new Set(["paths", "findings"]));
  });

  test("the user names the service and adds labels; OTEL_SERVICE_NAME wins over the label", () => {
    const labels = { ...ON, OTEL_RESOURCE_ATTRIBUTES: "service.name=from-labels,team=a%20b" };

    expect(telemetrySettings(labels)?.resource).toEqual({
      "service.name": "from-labels",
      "service.version": pkg.version,
      team: "a b",
    });

    expect(telemetrySettings({ ...labels, OTEL_SERVICE_NAME: "reviews" })?.resource["service.name"]).toBe("reviews");
  });

  test("the path of a signal goes before the query of the general endpoint", () => {
    const settings = telemetrySettings({
      ...ON,
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://collector.example.com/ingest/?tenant=ci",
    });

    expect(settings?.signals.traces?.url).toBe("https://collector.example.com/ingest/v1/traces?tenant=ci");
    expect(settings?.signals.metrics?.url).toBe("https://collector.example.com/ingest/v1/metrics?tenant=ci");
  });

  test("the credentials are the headers, the password of an endpoint, trusted keys and variables named like one", () => {
    const settings = telemetrySettings({
      ...ON,
      OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "https://me:pa%24s@collector.example.com/v1/traces",
      OTEL_EXPORTER_OTLP_HEADERS: "Authorization=Bearer%20head-secret,x-team=core,x-api-key=k1",
      LOCAL_API_KEY: "k2",
      KERPETEN_TRUSTED_ENDPOINTS: "ACME=https://mcp.acme.dev/",
      ACME: "short",
      GITHUB_TOKEN: "ghp_0123456789",
      PAGE_TOKENS: "12",
      PATH: "/usr/bin",
    });

    expect([...(settings?.secrets ?? [])].sort()).toEqual([
      "Bearer head-secret",
      "ghp_0123456789",
      "head-secret",
      "k1",
      "k2",
      "pa$s",
      "pa%24s",
      "short",
    ]);
  });

  const wrong: [string, Record<string, string>, string][] = [
    [
      "an unknown value of KERPETEN_TELEMETRY",
      { ...ON, KERPETEN_TELEMETRY: "on" },
      'KERPETEN_TELEMETRY is "on", which is no way to send telemetry; set it to otlp, or to off to send none',
    ],
    [
      "OTEL_SDK_DISABLED that is no boolean",
      { ...ON, OTEL_SDK_DISABLED: "1" },
      'OTEL_SDK_DISABLED is "1"; set it to true or false',
    ],
    [
      "another exporter",
      { ...ON, OTEL_TRACES_EXPORTER: "console" },
      'OTEL_TRACES_EXPORTER is "console", and Kerpeten sends traces only with otlp; set it to otlp, or to none to send no traces',
    ],
    [
      "another protocol",
      { ...ON, OTEL_EXPORTER_OTLP_PROTOCOL: "grpc" },
      'OTEL_EXPORTER_OTLP_PROTOCOL is "grpc", and Kerpeten sends only http/protobuf; set it to http/protobuf or leave it out, and name the HTTP port of the collector, often 4318',
    ],
    [
      "another protocol for one signal",
      { ...ON, OTEL_EXPORTER_OTLP_METRICS_PROTOCOL: "http/json" },
      'OTEL_EXPORTER_OTLP_METRICS_PROTOCOL is "http/json", and Kerpeten sends only http/protobuf; set it to http/protobuf or leave it out, and name the HTTP port of the collector, often 4318',
    ],
    [
      "no endpoint",
      { KERPETEN_TELEMETRY: "otlp" },
      "KERPETEN_TELEMETRY is on, but the traces have no endpoint; set OTEL_EXPORTER_OTLP_ENDPOINT to the address of your collector, such as https://collector.example.com:4318, or OTEL_EXPORTER_OTLP_TRACES_ENDPOINT, or set OTEL_TRACES_EXPORTER=none",
    ],
    [
      "an endpoint for the other signal only",
      { KERPETEN_TELEMETRY: "otlp", OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: ENDPOINT },
      "KERPETEN_TELEMETRY is on, but the metrics have no endpoint; set OTEL_EXPORTER_OTLP_ENDPOINT to the address of your collector, such as https://collector.example.com:4318, or OTEL_EXPORTER_OTLP_METRICS_ENDPOINT, or set OTEL_METRICS_EXPORTER=none",
    ],
    [
      "an endpoint without http",
      { ...ON, OTEL_EXPORTER_OTLP_ENDPOINT: "secret-host:4317" },
      "OTEL_EXPORTER_OTLP_ENDPOINT is no http or https address; set it to one, such as https://collector.example.com:4318",
    ],
    [
      "a password with a % that encodes nothing",
      { ...ON, OTEL_EXPORTER_OTLP_ENDPOINT: "https://me:pa%ss@collector.example.com" },
      "the password in OTEL_EXPORTER_OTLP_ENDPOINT cannot be read; write a % in it as %25, and any other special character percent-encoded",
    ],
    [
      "a header without a value",
      { ...ON, OTEL_EXPORTER_OTLP_HEADERS: "secret-value" },
      "OTEL_EXPORTER_OTLP_HEADERS cannot be read; write it as name=value pairs with a comma between them, and a comma, a % or a character outside ASCII in a value percent-encoded",
    ],
    [
      "a header value with a line break",
      { ...ON, OTEL_EXPORTER_OTLP_TRACES_HEADERS: "a=b%0Ac" },
      "OTEL_EXPORTER_OTLP_TRACES_HEADERS cannot be read; write it as name=value pairs with a comma between them, and a comma, a % or a character outside ASCII in a value percent-encoded",
    ],
    [
      "a timeout that is no number",
      { ...ON, OTEL_EXPORTER_OTLP_TIMEOUT: "10s" },
      'OTEL_EXPORTER_OTLP_TIMEOUT is "10s"; set it to a whole number of milliseconds, 1 or more',
    ],
    [
      "a resource attribute with a broken escape",
      { ...ON, OTEL_RESOURCE_ATTRIBUTES: "team=100%" },
      "OTEL_RESOURCE_ATTRIBUTES cannot be read; write it as name=value pairs with a comma between them, and a comma, a % or a character outside ASCII in a value percent-encoded",
    ],
    [
      "an unknown temporality",
      { ...ON, OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE: "none" },
      'OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE is "none"; set it to one of delta, cumulative, lowmemory',
    ],
    [
      "an unknown capture group",
      { ...ON, KERPETEN_TELEMETRY_CAPTURE: "paths,code" },
      'KERPETEN_TELEMETRY_CAPTURE names "code", which it does not know; list any of prompts, tools, findings, paths, with commas between them',
    ],
  ];

  for (const [name, env, message] of wrong) {
    test(`${name} is an error that names the variable and the fix`, () => {
      expect(problem(env)).toBe(message);
    });
  }
});

describe("captured content", () => {
  test("a value of a closed group gives nothing", () => {
    expect(capture(["tools"]).attributes("prompts", { a: "text" })).toEqual({});
  });

  test("a value that is too long is cut and a second attribute says how long it was", () => {
    const exact = "x".repeat(Capture.MAX_CHARS);

    expect(
      capture(["tools"]).attributes("tools", { a: exact, b: `${exact}yz`, c: { d: 1 }, e: 7, f: undefined }),
    ).toEqual({
      a: exact,
      b: exact,
      "kerpeten.truncated.b": Capture.MAX_CHARS + 2,
      c: '{"d":1}',
      e: 7,
    });
  });

  test("a credential is taken out before the cut, also as JSON escapes it", () => {
    const text = `${"x".repeat(Capture.MAX_CHARS - 4)}key-"1"`;

    expect(capture(["tools"], ['key-"1"']).attributes("tools", { a: text, b: { c: 'key-"1"' } })).toEqual({
      a: `${"x".repeat(Capture.MAX_CHARS - 4)}[tok`,
      "kerpeten.truncated.a": Capture.MAX_CHARS + 3,
      b: '{"c":"[token]"}',
    });
  });
});

describe("log fields", () => {
  const fields = {
    command: "review",
    ms: 12,
    ok: true,
    file: "src/a.ts",
    title: "Division",
    input: "pattern=x",
    error: "it broke",
    brand_new: "text",
    model: undefined,
  };

  test("only the fields on the list go out, and one attribute names those left out", () => {
    expect(logAttributes(fields, capture([]))).toEqual({
      "kerpeten.log.command": "review",
      "kerpeten.log.ms": 12,
      "kerpeten.log.ok": true,
      "kerpeten.log.dropped_fields": ["file", "title", "input", "error", "brand_new"],
    });
  });

  test("a capture group opens its own fields, and an error text or an unknown field stays closed", () => {
    expect(logAttributes(fields, capture(["paths", "findings", "tools", "prompts"]))).toMatchObject({
      "kerpeten.log.file": "src/a.ts",
      "kerpeten.log.title": "Division",
      "kerpeten.log.input": "pattern=x",
      "kerpeten.log.dropped_fields": ["error", "brand_new"],
    });

    expect(logAttributes(fields, capture(["paths"]))["kerpeten.log.dropped_fields"]).toEqual([
      "title",
      "input",
      "error",
      "brand_new",
    ]);
  });
});

describe("the type of an error", () => {
  test("is a status, a timeout, an abort or the name of the class, and never holds the message", () => {
    const refused = new APICallError({ message: "secret", url: "u", requestBodyValues: {}, statusCode: 429 });

    expect(errorType(refused)).toBe("429");
    expect(errorType(new RetryError({ message: "m", reason: "maxRetriesExceeded", errors: [refused] }))).toBe("429");
    expect(errorType(new DOMException("secret", "TimeoutError"))).toBe("TimeoutError");
    expect(errorType(new DOMException("secret", "AbortError"))).toBe("AbortError");
    expect(errorType(new UsageError("secret"))).toBe("UsageError");
    expect(errorType(new Error("secret"))).toBe("_OTHER");
    expect(errorType("secret")).toBe("_OTHER");
    expect(errorType(Object.assign(new Error("m"), { name: "secret" }))).toBe("_OTHER");
  });
});
