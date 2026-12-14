import { describe, expect, test } from "bun:test";
import { redactedValue, withoutTokens } from "../../../src/capability/mcp/mcp-utils.ts";

const TOKENS = ['acme"se\\cret', "docs-secret", "docs-secret-long"];

describe("mcp utils", () => {
  test("every token goes out of a text, the longest first", () => {
    expect(withoutTokens('a acme"se\\cret b docs-secret-long c docs-secret', TOKENS)).toBe(
      "a [token] b [token] c [token]",
    );
  });

  test("a token is replaced in its JSON-escaped form as well", () => {
    expect(withoutTokens(JSON.stringify({ header: 'acme"se\\cret' }), TOKENS)).toBe('{"header":"[token]"}');
  });

  test("a value keeps no token in any string, keys included, and keeps everything else", () => {
    const value = {
      "key docs-secret": ['acme"se\\cret', { inner: "x docs-secret-long", count: 2, on: true, none: null }],
    };

    expect(redactedValue(value, TOKENS)).toEqual({
      "key [token]": ["[token]", { inner: "x [token]", count: 2, on: true, none: null }],
    });
  });

  test("with no tokens a value is given back as it is", () => {
    const value = { text: "plain" };

    expect(redactedValue(value, [])).toEqual(value);
  });
});
