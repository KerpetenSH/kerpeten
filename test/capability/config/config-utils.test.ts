import { describe, expect, test } from "bun:test";
import { skillFolderFault } from "../../../src/capability/config/config-utils.ts";

describe("skillFolderFault", () => {
  test("refuses a lone surrogate, which YAML cannot hold but a string can", () => {
    expect(skillFolderFault("docs/\uD800skills")).toBe(
      "must not contain invisible characters, line or paragraph separators or lone surrogates",
    );

    expect(skillFolderFault("docs/\uDFFF")).toBeDefined();
  });

  test("keeps a character outside the BMP, which is a pair of surrogates", () => {
    expect(skillFolderFault("docs/\u{1F600}/skills")).toBeUndefined();
  });

  test("checks the NFKC form too, so a folded escape is refused and a plain folder is not", () => {
    expect(skillFolderFault("docs/．．")).toBe(
      "must be a directory from the repository root, without a leading or trailing /, an empty part or a . or .. part",
    );

    expect(skillFolderFault("～/skills")).toBe("must not start with ~: it is a directory from the repository root");

    expect(skillFolderFault("Ｃ:/skills")).toBe(
      "must not start with a drive letter: it is a directory from the repository root",
    );

    expect(skillFolderFault(".kerpeten/skills")).toBeUndefined();
  });
});
