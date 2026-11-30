import { expect, test } from "bun:test";
import { componentStatics, fixtureStatics, ROOT, sources } from "./arch-utils.ts";

test("a component and every class it extends within src/ have no static member but static readonly constants", async () => {
  const report = await componentStatics(
    ROOT,
    sources().map(([path]) => path),
  );

  expect(report.checked).toContain("src/capability/platform/GitHubCli.ts:GitHubCli");
  expect(report.checked).toContain("src/tools/RepoTool.ts:RepoTool");
  expect(report.statics).toEqual([]);
});

test("a static method, getter, field or block is found, also under a # name, and a static readonly constant is not", async () => {
  const report = await fixtureStatics([
    [
      "src/sample/Sample.ts",
      [
        '@Service("kerpeten:sample")',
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

test("a class beside a component in its file is judged on its own", async () => {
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

  expect(report.checked).toEqual(["src/sample/Sample.ts:Sample"]);
  expect(report.statics).toEqual(["src/sample/Sample.ts: class Sample has static parse"]);
});

test("every class up the extends chain of a component within the files is checked, and a package base ends it", async () => {
  const report = await fixtureStatics([
    [
      "src/sample/Sample.ts",
      [
        'import { Middle as Base } from "./Middle.ts";',
        "",
        '@FlowStep({ name: "sample" })',
        "export class Sample extends Base {}",
      ].join("\n"),
    ],
    [
      "src/sample/Middle.ts",
      ['import { Root } from "../root/Root.ts";', "", "export abstract class Middle extends Root {}"].join("\n"),
    ],
    [
      "src/root/Root.ts",
      [
        'import { CapabilityBase } from "@kerpetensh/harness-kit";',
        "",
        "export abstract class Root extends CapabilityBase {",
        "  protected static run(): void {}",
        "}",
      ].join("\n"),
    ],
    ["src/root/Loose.ts", ["export class Loose extends Error {", "  public static make(): void {}", "}"].join("\n")],
  ]);

  expect(report.checked).toEqual([
    "src/sample/Sample.ts:Sample",
    "src/sample/Middle.ts:Middle",
    "src/root/Root.ts:Root",
  ]);

  expect(report.statics).toEqual(["src/root/Root.ts: class Root has static run"]);
});

test("a base class the check cannot find fails loudly", async () => {
  const failure = await fixtureStatics([
    [
      "src/sample/Sample.ts",
      [
        'import { Gone } from "./Gone.ts";',
        "",
        '@Service("kerpeten:sample")',
        "export class Sample extends Gone {}",
      ].join("\n"),
    ],
  ]).then(
    () => "no failure",
    (error: unknown) => String(error),
  );

  expect(failure).toContain("the base class src/sample/Gone.ts:Gone is not declared in the checked files");
});
