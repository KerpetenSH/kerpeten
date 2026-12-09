import { expect, test } from "bun:test";
import { classStatics, fixtureStatics, ROOT, sources } from "./arch-utils.ts";

test("every class under src/ has no static member but static readonly constants", async () => {
  const report = await classStatics(
    ROOT,
    sources().map(([path]) => path),
  );

  expect(report.checked).toContain("src/capability/platform/GitHubCli.ts:GitHubCli");
  expect(report.checked).toContain("src/tools/RepoTool.ts:RepoTool");
  expect(report.checked).toContain("src/layer/comment/CommentMarker.ts:CommentMarker");
  expect(report.statics).toEqual([]);
});

test("a static method, getter, field or block is found, also under a # name, and a static readonly constant is not", async () => {
  const report = await fixtureStatics([
    [
      "src/sample/Sample.ts",
      [
        "export class Sample {",
        "  public static readonly LIMIT = 1;",
        "  private static readonly PATTERN = /a/;",
        "  static readonly #HIDDEN = 2;",
        "  public static parse(text: string): string {",
        "    return text;",
        "  }",
        "  private static async load(): Promise<void> {}",
        "  static get shown(): string {",
        '    return "";',
        "  }",
        "  protected static cache = new Map();",
        "  static #helper(): void {}",
        "  static #count = 0;",
        "  static {}",
        "  public parseAgain(): void {}",
        "}",
      ].join("\n"),
    ],
  ]);

  expect(report.statics).toEqual([
    "src/sample/Sample.ts: class Sample has static parse",
    "src/sample/Sample.ts: class Sample has static load",
    "src/sample/Sample.ts: class Sample has static shown",
    "src/sample/Sample.ts: class Sample has static cache",
    "src/sample/Sample.ts: class Sample has static #helper",
    "src/sample/Sample.ts: class Sample has static #count",
    "src/sample/Sample.ts: class Sample has static block",
  ]);
});

test("every class of a file is checked, a component or not", async () => {
  const report = await fixtureStatics([
    [
      "src/sample/Sample.ts",
      [
        "export class Helper {",
        "  public static parse(text: string): string {",
        "    return text;",
        "  }",
        "}",
        "",
        '@Tool({ name: "sample" })',
        "export class Sample {",
        "  public static parse(text: string): string {",
        "    return text;",
        "  }",
        "}",
      ].join("\n"),
    ],
  ]);

  expect(report.checked).toEqual(["src/sample/Sample.ts:Helper", "src/sample/Sample.ts:Sample"]);

  expect(report.statics).toEqual([
    "src/sample/Sample.ts: class Helper has static parse",
    "src/sample/Sample.ts: class Sample has static parse",
  ]);
});

test("a class is checked whatever it extends, a base from a package or a mixin call included", async () => {
  const report = await fixtureStatics([
    [
      "src/sample/Sample.ts",
      [
        'import { ProcessCapability } from "@kerpetensh/harness-kit";',
        "",
        "function mixed<T>(base: T): T {",
        "  return base;",
        "}",
        "",
        "export abstract class Root extends ProcessCapability {",
        "  protected static run(): void {}",
        "}",
        "",
        "export class Mixed extends mixed(Error) {",
        "  public static make(): void {}",
        "}",
      ].join("\n"),
    ],
    ["src/sample/Loose.ts", ["export class Loose extends Error {", "  public static make(): void {}", "}"].join("\n")],
  ]);

  expect(report.checked).toEqual([
    "src/sample/Sample.ts:Root",
    "src/sample/Sample.ts:Mixed",
    "src/sample/Loose.ts:Loose",
  ]);

  expect(report.statics).toEqual([
    "src/sample/Sample.ts: class Root has static run",
    "src/sample/Sample.ts: class Mixed has static make",
    "src/sample/Loose.ts: class Loose has static make",
  ]);
});

test("a default export and a class that is not exported are checked", async () => {
  const report = await fixtureStatics([
    [
      "src/sample/Defaulted.ts",
      [
        "export default class Defaulted {",
        "  public static make(): void {}",
        "}",
        "",
        "class Hidden {",
        "  public static build(): void {}",
        "}",
      ].join("\n"),
    ],
  ]);

  expect(report.statics).toEqual([
    "src/sample/Defaulted.ts: class Defaulted has static make",
    "src/sample/Defaulted.ts: class Hidden has static build",
  ]);
});

test("a class without a name fails loudly", async () => {
  const failure = await fixtureStatics([
    ["src/sample/Sample.ts", ["export default class {", "  public static make(): void {}", "}"].join("\n")],
  ]).then(
    () => "no failure",
    (error: unknown) => String(error),
  );

  expect(failure).toContain("src/sample/Sample.ts: a class has no name");
});
