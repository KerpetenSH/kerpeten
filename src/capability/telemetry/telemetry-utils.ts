import { type Assignment, UsageError } from "@kerpetensh/harness-kit";
import pkg from "../../../package.json" with { type: "json" };
import type { Env } from "../../app/types/app.ts";
import type { LogFields } from "../../log/types/log.ts";
import { shortLine } from "../../text/text-utils.ts";
import type { Capture } from "./Capture.ts";
import type {
  ActiveAgent,
  ActiveSpan,
  AgentCall,
  AgentResult,
  AssignmentSpan,
  AttributeValue,
  CallTokens,
  CaptureGroup,
  ModelCallEnd,
  ModelCallStart,
  Signal,
  SignalExporters,
  SignalTarget,
  TelemetryAttributes,
  TelemetrySettings,
  Temporality,
} from "./types/telemetry.ts";

const SIGNALS: readonly Signal[] = ["traces", "metrics", "logs"];

const CAPTURE_GROUPS: readonly CaptureGroup[] = ["prompts", "tools", "findings", "paths"];

const TEMPORALITIES: readonly Temporality[] = ["delta", "cumulative", "lowmemory"];

const DEFAULT_TIMEOUT_MS = 4_000;

const EXAMPLE_ENDPOINT = "https://collector.example.com:4318";

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;

const HEADER_VALUE = /^[\t\x20-\x7e]*$/;

const SECRET_NAME = /KEY|TOKEN|SECRET|PASSW|CREDENTIAL/i;

const CREDENTIAL_ENV = /_(API_KEY|TOKEN)$/;

const CREDENTIAL_HEADER = /auth|key|token|secret|passw|credential/i;

const MIN_SECRET_CHARS = 8;

const MAX_SHOWN_CHARS = 60;

const SAFE_LOG_FIELDS: ReadonlySet<string> = new Set([
  "added",
  "base",
  "cache_read_tokens",
  "cache_write_tokens",
  "calls",
  "capability",
  "category",
  "cause",
  "chars",
  "command",
  "comments",
  "compactions",
  "completed",
  "config_from",
  "config_hash",
  "cut",
  "cut_chars",
  "duplicate",
  "effort",
  "errors",
  "extra_review",
  "failed",
  "fallback",
  "files",
  "finding",
  "findings",
  "fit",
  "from",
  "gaps",
  "group",
  "guide_model",
  "guide_provider",
  "guides_left_out",
  "harness",
  "head",
  "held_tokens",
  "id",
  "impact",
  "inline",
  "input_tokens",
  "judge_effort",
  "judge_model",
  "judge_provider",
  "judged",
  "keep",
  "kerpeten",
  "kerpeten_line",
  "kerpeten_summary",
  "kind",
  "known",
  "last_reviewed",
  "line_comments",
  "listed",
  "merge",
  "mode",
  "model",
  "mr",
  "ms",
  "not_reviewed",
  "notes",
  "of",
  "ok",
  "omitted",
  "origin",
  "output_tokens",
  "parallel",
  "part",
  "part_chars",
  "partial",
  "parts",
  "people",
  "permission",
  "permissions",
  "platform",
  "profile",
  "project",
  "provider",
  "refused",
  "remaining",
  "repeated",
  "role",
  "scope",
  "server",
  "sessions",
  "shrink",
  "skills",
  "skipped_files",
  "source",
  "start_chars",
  "state",
  "status",
  "step",
  "steps",
  "stored",
  "summaries_left_out",
  "summary",
  "summary_calls",
  "tokens",
  "tool_calls",
  "trigger",
  "unread",
  "unsaved",
  "verdict",
  "why",
  "with_thumbs_down",
  "written",
]);

const CAPTURED_LOG_FIELDS: ReadonlyMap<string, CaptureGroup> = new Map<string, CaptureGroup>([
  ["file", "paths"],
  ["folder", "paths"],
  ["place", "paths"],
  ["skill", "paths"],
  ["start", "paths"],
  ["end", "paths"],
  ["start_line", "paths"],
  ["end_line", "paths"],
  ["title", "findings"],
  ["body", "findings"],
  ["fix", "findings"],
  ["input", "tools"],
  ["tool", "tools"],
  ["tools", "tools"],
]);

/** The settings of `KERPETEN_TELEMETRY` and `OTEL_*`, or undefined when nothing is to be sent; a wrong one throws a `UsageError`. */
export function telemetrySettings(env: Env): TelemetrySettings | undefined {
  const on = word(env, "KERPETEN_TELEMETRY");

  if (on === undefined || on === "off") return undefined;

  if (on !== "otlp") {
    throw new UsageError(
      `KERPETEN_TELEMETRY is ${shown(on)}, which is no way to send telemetry; set it to otlp, or to off to send none`,
    );
  }

  const disabled = word(env, "OTEL_SDK_DISABLED");

  if (disabled === "true") return undefined;

  if (disabled !== undefined && disabled !== "false") {
    throw new UsageError(`OTEL_SDK_DISABLED is ${shown(disabled)}; set it to true or false`);
  }

  const targets = SIGNALS.map((signal) => [signal, signalTarget(env, signal)] as const).filter(
    ([, target]) => target !== undefined,
  );

  if (targets.length === 0) return undefined;

  return {
    resource: resourceAttributes(env),
    signals: Object.fromEntries(targets),
    temporality: temporality(env),
    capture: captureGroups(env),
    secrets: secrets(env),
  };
}

export async function otlpExporters(settings: TelemetrySettings): Promise<SignalExporters> {
  const { OtlpExporters } = await import("./OtlpExporters.ts");

  return new OtlpExporters(settings);
}

/** One of a bounded set: an HTTP status, `TimeoutError`, `AbortError` or the name of the error's class. Never its message. */
export function errorType(error: unknown): string {
  if (!(error instanceof Error)) return "_OTHER";

  if ("lastError" in error && error.lastError instanceof Error) return errorType(error.lastError);

  const status = "statusCode" in error ? error.statusCode : "status" in error ? error.status : undefined;

  if (typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599) return String(status);

  if (error.name === "TimeoutError" || error.name === "AbortError") return error.name;

  const { name } = error.constructor;

  return name === "" || name === "Error" ? "_OTHER" : name;
}

export function newAgent(name: AgentCall["name"], session?: ActiveAgent): ActiveAgent {
  return { name, tokens: { input: 0, output: 0, unknown: 0 }, ...(session === undefined ? {} : { session }) };
}

export function countTokens(agent: ActiveAgent, { input, output }: CallTokens): void {
  for (let each: ActiveAgent | undefined = agent; each !== undefined; each = each.session) {
    each.tokens.input += input ?? 0;
    each.tokens.output += output ?? 0;

    if (input === undefined || output === undefined) each.tokens.unknown++;
  }
}

export function usageAttributes({ tokens }: ActiveAgent): Record<string, AttributeValue> {
  return definedAttributes({
    "gen_ai.usage.input_tokens": tokens.input,
    "gen_ai.usage.output_tokens": tokens.output,
    "kerpeten.agent.calls_without_usage": tokens.unknown === 0 ? undefined : tokens.unknown,
  });
}

/** The span that what is done now belongs to: that of the open finding or part, else that of the session or stage. */
export function openSpan(active: ActiveSpan): ActiveSpan {
  return active.assignment ?? active;
}

/** Undefined for an assignment the span of its session already stands for. */
export function assignmentSpan(call: AgentCall, { log }: Assignment): AssignmentSpan | undefined {
  if (log?.follow_up === true) return { name: `${call.name}.follow_up`, attributes: {} };

  if (typeof log?.finding === "number" && call.finding === undefined)
    return {
      name: `${call.name}.finding`,
      attributes: {
        "kerpeten.finding.number": log.finding,
        "kerpeten.extra_review.name": typeof log.extra_review === "string" ? log.extra_review : undefined,
      },
    };

  if (typeof log?.part === "string" && call.part === undefined)
    return {
      name: `${call.name}.part`,
      attributes: {
        "kerpeten.part.number": Number.parseInt(log.part, 10),
        "kerpeten.extra_review.name": call.extraReview,
      },
    };

  return undefined;
}

/** Why a run gave no answer although it threw nothing: the kind of a failed call, or a run its model failed. */
export function resultFailure(result: unknown): string | undefined {
  if (typeof result !== "object" || result === null) return undefined;

  const { ok, kind, partialReason } = result as AgentResult;

  if (ok === false) return kind ?? "_OTHER";

  return partialReason === "model_error" ? partialReason : undefined;
}

export function definedAttributes(attributes: TelemetryAttributes): Record<string, AttributeValue> {
  const defined: Record<string, AttributeValue> = {};

  for (const [name, value] of Object.entries(attributes)) if (value !== undefined) defined[name] = value;

  return defined;
}

/** A log field that is on neither list is left out, and `kerpeten.log.dropped_fields` names it. */
export function logAttributes(fields: LogFields, capture: Capture): Record<string, AttributeValue> {
  const attributes: Record<string, AttributeValue> = {};
  const dropped: string[] = [];

  for (const [name, value] of Object.entries(fields)) {
    if (value === undefined) continue;

    const group = CAPTURED_LOG_FIELDS.get(name);

    if (SAFE_LOG_FIELDS.has(name)) attributes[`kerpeten.log.${name}`] = value;
    else if (group !== undefined && capture.opens(group))
      Object.assign(attributes, capture.attributes(group, { [`kerpeten.log.${name}`]: value }));
    else dropped.push(name);
  }

  if (dropped.length > 0) attributes["kerpeten.log.dropped_fields"] = dropped;

  return attributes;
}

export function inputMessages(messages: ModelCallStart["messages"]): readonly object[] {
  return messages.map(({ role, content }) => ({
    role,
    parts: typeof content === "string" ? [textPart(content)] : content.map(messagePart),
  }));
}

export function outputMessages({ content, finishReason }: ModelCallEnd): readonly object[] {
  return [{ role: "assistant", parts: content.map(messagePart), finish_reason: finishReason }];
}

export function systemInstructions(instructions: ModelCallStart["instructions"]): readonly object[] {
  if (instructions === undefined) return [];

  return [instructions].flat().map((message) => textPart(typeof message === "string" ? message : message.content));
}

function textPart(content: string): object {
  return { type: "text", content };
}

function messagePart(part: object): object {
  const { type, text, toolCallId, toolName, input, output } = part as Readonly<Record<string, unknown>>;

  switch (type) {
    case "text":
    case "reasoning":
      return { type, content: text };

    case "tool-call":
      return { type: "tool_call", id: toolCallId, name: toolName, arguments: input };

    case "tool-result":
      return { type: "tool_call_response", id: toolCallId, response: output };

    default:
      return { type };
  }
}

function given(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();

  return value === "" ? undefined : value;
}

function word(env: Env, name: string): string | undefined {
  return given(env, name)?.toLowerCase();
}

function shown(value: string): string {
  return JSON.stringify(shortLine(value, MAX_SHOWN_CHARS));
}

function signalTarget(env: Env, signal: Signal): SignalTarget | undefined {
  const name = `OTEL_${signal.toUpperCase()}_EXPORTER`;
  const exporter = word(env, name) ?? (signal === "logs" ? "none" : "otlp");

  if (exporter === "none") return undefined;

  if (exporter !== "otlp") {
    throw new UsageError(
      `${name} is ${shown(exporter)}, and Kerpeten sends ${signal} only with otlp; set it to otlp, or to none to send no ${signal}`,
    );
  }

  checkProtocol(env, signal);

  return { url: endpoint(env, signal, name), headers: headers(env, signal), timeoutMs: timeoutMs(env, signal) };
}

function otlpNames(signal: Signal, setting: string): readonly [string, string] {
  return [`OTEL_EXPORTER_OTLP_${signal.toUpperCase()}_${setting}`, `OTEL_EXPORTER_OTLP_${setting}`];
}

function otlpSetting(env: Env, signal: Signal, setting: string): readonly [string, string] | undefined {
  for (const name of otlpNames(signal, setting)) {
    const value = given(env, name);

    if (value !== undefined) return [name, value];
  }

  return undefined;
}

function checkProtocol(env: Env, signal: Signal): void {
  const [name, protocol] = otlpSetting(env, signal, "PROTOCOL") ?? [];

  if (protocol === undefined || protocol.toLowerCase() === "http/protobuf") return;

  throw new UsageError(
    `${name} is ${shown(protocol)}, and Kerpeten sends only http/protobuf; set it to http/protobuf or leave it out, and name the HTTP port of the collector, often 4318`,
  );
}

function endpoint(env: Env, signal: Signal, exporterName: string): string {
  const [own, general] = otlpNames(signal, "ENDPOINT");
  const [name, value] = otlpSetting(env, signal, "ENDPOINT") ?? [];

  if (name === undefined || value === undefined) {
    throw new UsageError(
      `KERPETEN_TELEMETRY is on, but the ${signal} have no endpoint; set ${general} to the address of your collector, such as ${EXAMPLE_ENDPOINT}, or ${own}, or set ${exporterName}=none`,
    );
  }

  const url = URL.canParse(value) ? new URL(value) : undefined;

  if (url === undefined || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new UsageError(`${name} is no http or https address; set it to one, such as ${EXAMPLE_ENDPOINT}`);
  }

  if (urlPassword(url) === undefined) {
    throw new UsageError(
      `the password in ${name} cannot be read; write a % in it as %25, and any other special character percent-encoded`,
    );
  }

  if (name === own) return value;

  url.pathname = `${url.pathname.replace(/\/+$/, "")}/v1/${signal}`;

  return url.href;
}

/** The password of `url` as it is, empty without one; undefined when its percent-encoding is broken. */
function urlPassword(url: URL): string | undefined {
  try {
    return decodeURIComponent(url.password);
  } catch {
    return undefined;
  }
}

function headers(env: Env, signal: Signal): Record<string, string> {
  const merged: Record<string, string> = {};

  for (const name of [...otlpNames(signal, "HEADERS")].reverse()) {
    for (const [key, value] of pairs(env, name)) {
      if (!HEADER_NAME.test(key) || !HEADER_VALUE.test(value)) throw wrongPairs(name);

      merged[key] = value;
    }
  }

  return merged;
}

function timeoutMs(env: Env, signal: Signal): number {
  const [name, value] = otlpSetting(env, signal, "TIMEOUT") ?? [];

  if (value === undefined) return DEFAULT_TIMEOUT_MS;

  const timeout = Number(value);

  if (!Number.isSafeInteger(timeout) || timeout < 1) {
    throw new UsageError(`${name} is ${shown(value)}; set it to a whole number of milliseconds, 1 or more`);
  }

  return timeout;
}

function pairs(env: Env, name: string): readonly (readonly [string, string])[] {
  return (given(env, name) ?? "")
    .split(",")
    .filter((pair) => pair.trim() !== "")
    .map((pair) => {
      const at = pair.indexOf("=");
      const key = pair.slice(0, at).trim();

      if (at < 1 || key === "") throw wrongPairs(name);

      try {
        return [decodeURIComponent(key), decodeURIComponent(pair.slice(at + 1).trim())] as const;
      } catch {
        throw wrongPairs(name);
      }
    });
}

function wrongPairs(name: string): UsageError {
  return new UsageError(
    `${name} cannot be read; write it as name=value pairs with a comma between them, and a comma, a % or a character outside ASCII in a value percent-encoded`,
  );
}

function resourceAttributes(env: Env): Record<string, string> {
  const labels = Object.fromEntries(pairs(env, "OTEL_RESOURCE_ATTRIBUTES"));

  return {
    "service.version": pkg.version,
    ...labels,
    "service.name": given(env, "OTEL_SERVICE_NAME") ?? labels["service.name"] ?? "kerpeten",
  };
}

function temporality(env: Env): Temporality {
  const name = "OTEL_EXPORTER_OTLP_METRICS_TEMPORALITY_PREFERENCE";
  const value = word(env, name) ?? "delta";
  const known = TEMPORALITIES.find((candidate) => candidate === value);

  if (known === undefined) {
    throw new UsageError(`${name} is ${shown(value)}; set it to one of ${TEMPORALITIES.join(", ")}`);
  }

  return known;
}

function captureGroups(env: Env): ReadonlySet<CaptureGroup> {
  const name = "KERPETEN_TELEMETRY_CAPTURE";

  const names = (given(env, name) ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== "");

  return new Set(
    names.map((entry) => {
      const group = CAPTURE_GROUPS.find((candidate) => candidate === entry);

      if (group !== undefined) return group;

      throw new UsageError(
        `${name} names ${shown(entry)}, which it does not know; list any of ${CAPTURE_GROUPS.join(", ")}, with commas between them`,
      );
    }),
  );
}

/** The values of the variables that hold a credential. One known only by a loose name needs a length, so that a setting such as TOKEN_LIMIT=5 masks nothing. */
function secrets(env: Env): readonly string[] {
  const trusted = (env.KERPETEN_TRUSTED_ENDPOINTS ?? "").split(/[\s,]+/).map((entry) => entry.split("=")[0] ?? "");
  const found = new Set<string>();

  for (const [name, raw] of Object.entries(env)) {
    const value = raw?.trim() ?? "";

    if (value === "") continue;

    const credential = trusted.includes(name) || CREDENTIAL_ENV.test(name);

    if (credential || (SECRET_NAME.test(name) && value.length >= MIN_SECRET_CHARS)) found.add(value);
  }

  for (const signal of SIGNALS) {
    for (const name of otlpNames(signal, "HEADERS")) {
      for (const [header, value] of pairs(env, name)) {
        const bare = value.replace(/^(?:Bearer|Basic)\s+/i, "");

        if (bare !== "" && (CREDENTIAL_HEADER.test(header) || bare.length >= MIN_SECRET_CHARS))
          found.add(value).add(bare);
      }
    }

    for (const name of otlpNames(signal, "ENDPOINT")) {
      const value = given(env, name);

      if (value === undefined || !URL.canParse(value)) continue;

      const url = new URL(value);

      if (url.password !== "") found.add(url.password).add(urlPassword(url) ?? url.password);
    }
  }

  return [...found];
}
