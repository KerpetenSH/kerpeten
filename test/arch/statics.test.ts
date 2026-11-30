import { expect, test } from "bun:test";
import { COMPONENT_DECORATORS, markedClasses, sources, staticMembers } from "./arch-utils.ts";

function declaredClass(source: string): string | undefined {
  return /^export (?:abstract )?class (\w+)/m.exec(source)?.[1];
}

function extendedClass(source: string): string | undefined {
  return /^export (?:abstract )?class \w+ extends (\w+)/m.exec(source)?.[1];
}

test("a component and a base class a component extends have no static member but static readonly constants", () => {
  const files = sources();
  const components = files.filter(([, source]) => markedClasses(source, COMPONENT_DECORATORS).length > 0);
  const bases = new Set(components.flatMap(([, source]) => extendedClass(source) ?? []));

  const found = files
    .filter(
      ([, source]) => components.some(([, marked]) => marked === source) || bases.has(declaredClass(source) ?? ""),
    )
    .flatMap(([path, source]) => staticMembers(source).map((name) => `${path}: static ${name}`));

  expect(bases).toContain("GitHubCli");
  expect(found).toEqual([]);
});

test("a static method, getter or field is found and a static readonly constant is not", () => {
  const source = [
    "export class Sample {",
    "  public static readonly LIMIT = 1;",
    "  private static readonly PATTERN = /a/;",
    "  public static parse(text: string): string {",
    "  private static async load(): Promise<void> {",
    "  static get shown(): string {",
    "  protected static cache = new Map();",
    "}",
  ].join("\n");

  expect(staticMembers(source)).toEqual(["parse", "load", "get", "cache"]);
});
