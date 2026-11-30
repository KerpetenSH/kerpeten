import { expect, test } from "bun:test";
import { COMPONENT_DECORATORS, markedClasses, sources, staticMembers } from "./arch-utils.ts";

test("a class marked as a component has no static member but static readonly constants", () => {
  const found = sources().flatMap(([path, source]) =>
    markedClasses(source, COMPONENT_DECORATORS).length === 0
      ? []
      : staticMembers(source).map((name) => `${path}: static ${name}`),
  );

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
