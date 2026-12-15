import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { FindingFingerprint } from "../../../src/layer/finding/FindingFingerprint.ts";
import { component } from "../../harnesses/harnesses-utils.ts";

const fingerprint = await component(FindingFingerprint, [FindingFingerprint]);

const LINES = ["if (y === 0) {", "  return x / y;", "}"];

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

describe("finding fingerprint", () => {
  test("is the SHA-256 in 64 lowercase hex characters of the JSON of the path, the category and the lines", () => {
    const value = fingerprint.of("src/a.ts", "bug", LINES);

    expect(value).toMatch(/^[0-9a-f]{64}$/);
    expect(value).toBe(sha256(JSON.stringify(["src/a.ts", "bug", ["if (y === 0) {", "return x / y;", "}"]])));
  });

  test("changes with the content of the lines, the path and the category", () => {
    const value = fingerprint.of("src/a.ts", "bug", LINES);

    expect(fingerprint.of("src/a.ts", "bug", ["if (y === 0) {", "  return x * y;", "}"])).not.toBe(value);
    expect(fingerprint.of("src/b.ts", "bug", LINES)).not.toBe(value);
    expect(fingerprint.of("src/a.ts", "security", LINES)).not.toBe(value);
  });

  test("ignores indentation, trailing whitespace, the width of inner whitespace and a carriage return at the end", () => {
    const value = fingerprint.of("src/a.ts", "bug", LINES);

    expect(fingerprint.of("src/a.ts", "bug", ["\tif (y === 0) {  ", "\t\treturn x / y;", "}\r"])).toBe(value);
    expect(fingerprint.of("src/a.ts", "bug", ["if  (y\t===   0) {", "return x / y;", "}"])).toBe(value);
  });

  test("keeps whitespace between words, empty lines and the line breaks themselves", () => {
    const value = fingerprint.of("src/a.ts", "bug", ["a b"]);

    expect(fingerprint.of("src/a.ts", "bug", ["ab"])).not.toBe(value);
    expect(fingerprint.of("src/a.ts", "bug", ["a", "b"])).not.toBe(value);
    expect(fingerprint.of("src/a.ts", "bug", ["a b", ""])).not.toBe(value);
    expect(fingerprint.of("src/a.ts", "bug", ["a b", "   "])).toBe(fingerprint.of("src/a.ts", "bug", ["a b", ""]));
  });

  test("cannot be made equal by moving text between the path, the category and the lines", () => {
    expect(fingerprint.of("a", "bug", ["bug"])).not.toBe(fingerprint.of("a\nbug", "bug", []));
    expect(fingerprint.of('a","bug', "bug", ["b"])).not.toBe(fingerprint.of("a", "bug", ["bug", "b"]));
  });
});
