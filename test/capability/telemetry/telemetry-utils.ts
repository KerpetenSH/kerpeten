import { commit, sh, tempRepo, write } from "../git/git-utils.ts";
import { FakeModelServer } from "./FakeModelServer.ts";
import { OtlpMessageReader } from "./OtlpMessageReader.ts";
import type { OtlpMessage, OtlpSchema, ReceivedLog, ReceivedPoint, ReceivedSpan } from "./types/otlp.ts";

const VALUE: OtlpSchema = {
  1: ["string", "text"],
  2: ["bool", "bool"],
  3: ["int", "int"],
  4: ["double", "double"],
  5: ["array", () => ({ 1: ["values", VALUE, "repeated"] })],
  6: ["map", () => ({ 1: ["values", PAIR, "repeated"] })],
};

const PAIR: OtlpSchema = { 1: ["key", "text"], 2: ["value", () => VALUE] };

const RESOURCE: OtlpSchema = { 1: ["attributes", PAIR, "repeated"] };

const SCOPE: OtlpSchema = { 1: ["name", "text"], 2: ["version", "text"] };

const SPAN: OtlpSchema = {
  1: ["traceId", "bytes"],
  2: ["spanId", "bytes"],
  4: ["parentId", "bytes"],
  5: ["name", "text"],
  6: ["kind", "int"],
  7: ["start", "fixed64"],
  8: ["end", "fixed64"],
  9: ["attributes", PAIR, "repeated"],
  15: ["status", { 2: ["message", "text"], 3: ["code", "int"] }],
};

const NUMBER_POINT: OtlpSchema = {
  4: ["double", "double"],
  6: ["int", "signed64"],
  7: ["attributes", PAIR, "repeated"],
};

const HISTOGRAM_POINT: OtlpSchema = {
  4: ["count", "fixed64"],
  5: ["sum", "double"],
  9: ["attributes", PAIR, "repeated"],
};

const METRIC: OtlpSchema = {
  1: ["name", "text"],
  3: ["unit", "text"],
  7: ["sum", { 1: ["points", NUMBER_POINT, "repeated"], 2: ["temporality", "int"] }],
  9: ["histogram", { 1: ["points", HISTOGRAM_POINT, "repeated"], 2: ["temporality", "int"] }],
};

const LOG: OtlpSchema = {
  3: ["severity", "text"],
  5: ["body", VALUE],
  6: ["attributes", PAIR, "repeated"],
  9: ["traceId", "bytes"],
  10: ["spanId", "bytes"],
};

function request(item: OtlpSchema): OtlpSchema {
  const scoped: OtlpSchema = { 1: ["scope", SCOPE], 2: ["items", item, "repeated"] };

  return { 1: ["resources", { 1: ["resource", RESOURCE], 2: ["scopes", scoped, "repeated"] }, "repeated"] };
}

function list(value: unknown): readonly OtlpMessage[] {
  return (value ?? []) as readonly OtlpMessage[];
}

function plain(value: OtlpMessage | undefined): unknown {
  if (value === undefined) return undefined;
  if (value.array !== undefined) return list((value.array as OtlpMessage).values).map(plain);
  if (value.map !== undefined) return pairs((value.map as OtlpMessage).values);

  return value.string ?? value.bool ?? value.int ?? value.double;
}

function pairs(value: unknown): Record<string, unknown> {
  return Object.fromEntries(list(value).map((pair) => [String(pair.key), plain(pair.value as OtlpMessage)]));
}

function hex(value: unknown): string {
  return value instanceof Uint8Array ? Buffer.from(value).toString("hex") : "";
}

function items(bytes: Uint8Array, item: OtlpSchema) {
  return list(new OtlpMessageReader(bytes).read(request(item)).resources).flatMap((resource) =>
    list(resource.scopes).flatMap((scope) =>
      list(scope.items).map((found) => ({
        found,
        scope: String((scope.scope as OtlpMessage).name),
        resource: pairs((resource.resource as OtlpMessage).attributes),
      })),
    ),
  );
}

export function decodedSpans(bytes: Uint8Array): readonly ReceivedSpan[] {
  return items(bytes, SPAN).map(({ found, scope, resource }) => ({
    traceId: hex(found.traceId),
    spanId: hex(found.spanId),
    parentId: hex(found.parentId),
    name: String(found.name),
    kind: Number(found.kind),
    start: Number(found.start),
    end: Number(found.end),
    status: Number((found.status as OtlpMessage | undefined)?.code ?? 0),
    attributes: pairs(found.attributes),
    scope,
    resource,
  }));
}

export function decodedPoints(bytes: Uint8Array): readonly ReceivedPoint[] {
  return items(bytes, METRIC).flatMap(({ found }) => {
    const data = (found.sum ?? found.histogram) as OtlpMessage;

    return list(data.points).map((point) => ({
      metric: String(found.name),
      unit: String(found.unit),
      temporality: Number(data.temporality),
      value: Number(point.sum ?? point.int ?? point.double ?? 0),
      count: Number(point.count ?? 0),
      attributes: pairs(point.attributes),
    }));
  });
}

export function decodedLogs(bytes: Uint8Array): readonly ReceivedLog[] {
  return items(bytes, LOG).map(({ found }) => ({
    severity: String(found.severity),
    body: plain(found.body as OtlpMessage),
    traceId: hex(found.traceId),
    spanId: hex(found.spanId),
    attributes: pairs(found.attributes),
  }));
}

export function spanTree(spans: readonly ReceivedSpan[], shown: (span: ReceivedSpan) => string): string[] {
  const below = (parentId: string, depth: number): string[] =>
    spans
      .filter((span) => span.parentId === parentId)
      .sort((one, other) => one.start - other.start)
      .flatMap((span) => [`${"  ".repeat(depth)}${shown(span)}`, ...below(span.spanId, depth + 1)]);

  return below("", 0);
}

export function twoPartRepo(modelUrl: string, extraConfig = ""): string {
  const dir = tempRepo("kerpeten-telemetry-");

  const model = (name: string) =>
    `{ provider: openai, model: ${name}, base_url: "${modelUrl}", api_key_env: FAKE_API_KEY }`;

  write(dir, {
    ".kerpeten.yml": `models:\n  reviewer: ${model(FakeModelServer.REVIEWER)}\n  judge: ${model(FakeModelServer.JUDGE)}\n${extraConfig}`,
    "src/a.ts": "export const a = 1;\n",
    "src/b.ts": "export const b = 1;\n",
    "src/other.ts": "export const other = 'MARKERTOOLARG MARKERTOOLRESULT';\n",
  });

  commit(dir, "base");
  sh(dir, ["checkout", "-q", "-b", "feature"]);

  const filler = `// ${"MARKERCODE ".repeat(9)}\n`.repeat(700);

  write(dir, { "src/a.ts": `export const a = 2;\n${filler}`, "src/b.ts": `export const b = 2;\n${filler}` });
  commit(dir, "change MARKERTITLE");

  return dir;
}

export function reviewEnv(modelUrl: string, extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  return {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
    FAKE_API_KEY: "MARKERMODELKEY",
    KERPETEN_TRUSTED_ENDPOINTS: `FAKE_API_KEY=${modelUrl}`,
    ...extra,
  };
}

export async function runProcess(
  command: readonly string[],
  cwd: string,
  env: Readonly<Record<string, string>>,
): Promise<{ code: number; out: string; err: string; ms: number }> {
  const start = performance.now();
  const child = Bun.spawn([...command], { cwd, env: { ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });

  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);

  return { code, out, err, ms: performance.now() - start };
}
