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

test("a base reached through a default import, a re-export or a namespace import is followed", async () => {
  const report = await fixtureStatics([
    [
      "src/sample/Samples.ts",
      [
        'import Defaulted from "../base/Defaulted.ts";',
        'import { Again } from "../base/again.ts";',
        'import * as bases from "../base/Plain.ts";',
        "",
        '@Service("kerpeten:first")',
        "export class First extends Defaulted {}",
        "",
        '@Service("kerpeten:second")',
        "export class Second extends Again {}",
        "",
        '@Service("kerpeten:third")',
        "export class Third extends bases.Plain {}",
      ].join("\n"),
    ],
    ["src/base/Defaulted.ts", ["export default class Defaulted {", "  public static make(): void {}", "}"].join("\n")],
    ["src/base/again.ts", 'export { Plain as Again } from "./Plain.ts";'],
    ["src/base/Plain.ts", ["export class Plain {", "  public static build(): void {}", "}"].join("\n")],
  ]);

  expect(report.checked).toEqual([
    "src/sample/Samples.ts:First",
    "src/base/Defaulted.ts:Defaulted",
    "src/sample/Samples.ts:Second",
    "src/base/Plain.ts:Plain",
    "src/sample/Samples.ts:Third",
  ]);

  expect(report.statics).toEqual([
    "src/base/Defaulted.ts: class Defaulted has static make",
    "src/base/Plain.ts: class Plain has static build",
  ]);
});

test("a class outside every component's chain is ignored whatever it extends", async () => {
  const report = await fixtureStatics([
    [
      "src/sample/Sample.ts",
      [
        'import * as bases from "./Plain.ts";',
        "",
        "function mixed<T>(base: T): T {",
        "  return base;",
        "}",
        "",
        "export class Mixed extends mixed(Error) {}",
        "",
        "export class Qualified extends bases.Plain {}",
        "",
        '@Service("kerpeten:sample")',
        "export class Sample {}",
      ].join("\n"),
    ],
    ["src/sample/Plain.ts", ["export class Plain {", "  public static build(): void {}", "}"].join("\n")],
  ]);

  expect(report.checked).toEqual(["src/sample/Sample.ts:Sample"]);
  expect(report.statics).toEqual([]);
});

test("a base class of a component that the check cannot resolve fails loudly", async () => {
  const missing = await fixtureStatics([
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

  const mixed = await fixtureStatics([
    [
      "src/sample/Sample.ts",
      [
        "function mixed<T>(base: T): T {",
        "  return base;",
        "}",
        "",
        '@Service("kerpeten:sample")',
        "export class Sample extends mixed(Error) {}",
      ].join("\n"),
    ],
  ]).then(
    () => "no failure",
    (error: unknown) => String(error),
  );

  expect(missing).toContain(
    "src/sample/Sample.ts: class Sample extends Gone, which the check cannot resolve to a class",
  );

  expect(mixed).toContain(
    "src/sample/Sample.ts: class Sample extends mixed(Error), which the check cannot resolve to a class",
  );
});
