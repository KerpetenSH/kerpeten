import { describe, expect, test } from "bun:test";
import { cut, terminalLines } from "../../src/text/text-utils.ts";

describe("Text.cut", () => {
  test("keeps text within the limit and never ends on a lone high surrogate", () => {
    expect(cut("abc", 3)).toEqual({ text: "abc", cut: false });
    expect(cut("abcd", 3)).toEqual({ text: "abc", cut: true });
    expect(cut("ab\u{1F600}", 3)).toEqual({ text: "ab", cut: true });
    expect(cut("\u{1F600}", 1)).toEqual({ text: "", cut: true });
    expect(cut("abc", 0)).toEqual({ text: "", cut: true });
  });
});

describe("lines for the terminal", () => {
  test("keep their spaces and tabs, and lose what controls the terminal", () => {
    expect(terminalLines('  const a = "x  y";\r\n\tb\n\u001b[2Jc')).toEqual(['  const a = "x  y";', "\tb", "�[2Jc"]);
  });
});
