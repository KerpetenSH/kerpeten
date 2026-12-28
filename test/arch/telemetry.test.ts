import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { ROOT } from "./arch-utils.ts";

function imports(path: string) {
  return new Bun.Transpiler({ loader: "ts" }).scanImports(readFileSync(join(ROOT, path), "utf8"));
}

function reached(entry: string): ReadonlyMap<string, readonly string[]> {
  const packages = new Map<string, readonly string[]>();
  const open = [entry];

  for (let path = open.pop(); path !== undefined; path = open.pop()) {
    if (packages.has(path)) continue;

    const statics = imports(path).filter((found) => found.kind === "import-statement");
    const from = dirname(path);

    packages.set(
      path,
      statics.map((found) => found.path).filter((found) => !found.startsWith(".")),
    );

    open.push(
      ...statics
        .map((found) => found.path)
        .filter((found) => found.startsWith(".") && found.endsWith(".ts"))
        .map((found) => normalize(join(from, found))),
    );
  }

  return packages;
}

test("a start of the program loads no module of OpenTelemetry: it comes with the live telemetry, which only a review loads", () => {
  const started = reached("src/app/app-utils.ts");

  const using = [...started].filter(([, packages]) => packages.some((name) => name.startsWith("@opentelemetry/")));

  expect(started.has("src/capability/telemetry/Telemetry.ts")).toBe(true);
  expect(started.has("src/capability/telemetry/LiveTelemetry.ts")).toBe(false);
  expect(using).toEqual([]);

  const live = [...reached("src/capability/telemetry/LiveTelemetry.ts").values()].flat();

  expect(live).toContain("@opentelemetry/sdk-trace");
});

test("nothing is registered globally with OpenTelemetry, where the spans of other libraries would join", () => {
  const files = [...new Bun.Glob("src/**/*.ts").scanSync({ cwd: ROOT })].sort();
  const GLOBAL = /\bsetGlobal\w+\(|\bset\w*Provider\(|\bsetLogger\(|\bregister\(/;

  expect(files.filter((path) => GLOBAL.test(readFileSync(join(ROOT, path), "utf8")))).toEqual([]);
});
