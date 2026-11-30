import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, rmSync, symlinkSync } from "node:fs";
import { GitDiff } from "../../../src/capability/git/GitDiff.ts";
import { changedPaths } from "../../../src/capability/git/git-utils.ts";
import { Patch } from "../../../src/capability/git/Patch.ts";
import type { DiffResult } from "../../../src/capability/git/types/git.ts";
import { ChangeFilter } from "../../../src/layer/change/ChangeFilter.ts";
import { runComponent } from "../../app/app-utils.ts";
import { commit, sh, submoduleCommit, tempRepo, write } from "../../capability/git/git-utils.ts";
import { component } from "../../harnesses/harnesses-utils.ts";
import {
  binarySection,
  deletedSection,
  linkSection,
  NO_LISTS,
  renameSection,
  textDiff,
  textSection,
} from "./change-utils.ts";

const filter = await component(ChangeFilter, [ChangeFilter]);

const dirs: string[] = [];

function repo(prefix: string): string {
  const dir = tempRepo(prefix);

  dirs.push(dir);

  return dir;
}

async function diffOf(dir: string, base: string, head: string): Promise<DiffResult> {
  return (await runComponent(GitDiff, { repo: dir })).between(base, head);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const mixed: DiffResult = {
  files: [
    { status: "modified", path: "bun.lock" },
    { status: "modified", path: "logo.png" },
    { status: "modified", path: "src/a.ts" },
    { status: "modified", path: "vendor/x.go" },
    { status: "modified", path: "yarn.lock" },
  ],
  patch: [
    textSection("bun.lock"),
    binarySection("logo.png"),
    textSection("src/a.ts"),
    textSection("vendor/x.go"),
    textSection("yarn.lock"),
  ].join(""),
};

describe("change filter", () => {
  test("the built-in rules apply with no list of the project", () => {
    const result = filter.apply(textDiff(["bun.lock", "src/a.ts"]), NO_LISTS);

    expect(result).toEqual({
      files: [{ status: "modified", path: "src/a.ts" }],
      patch: textSection("src/a.ts"),
      skipped: [{ path: "bun.lock", rule: "lockfile" }],
    });
  });

  test("a diff with no mechanical file comes back whole", () => {
    const diff = textDiff(["README.md", "src/a.ts"]);

    expect(filter.apply(diff, NO_LISTS)).toEqual({ ...diff, skipped: [] });
    expect(filter.apply({ files: [], patch: "" }, NO_LISTS)).toEqual({ files: [], patch: "", skipped: [] });
  });

  test("ignore adds to the built-in rules and is reported with the first glob that matched", () => {
    const result = filter.apply(mixed, { ignore: ["**/*.md", "vendor/**", "**/*.go"], include: [] });

    expect(result.skipped).toEqual([
      { path: "bun.lock", rule: "lockfile" },
      { path: "logo.png", rule: "binary" },
      { path: "vendor/x.go", rule: "ignore", pattern: "vendor/**" },
      { path: "yarn.lock", rule: "lockfile" },
    ]);

    expect(result.files).toEqual([{ status: "modified", path: "src/a.ts" }]);
    expect(result.patch).toBe(textSection("src/a.ts"));
  });

  test("a file a built-in rule and an ignore glob both match is reported under the built-in rule", () => {
    const lists = { ignore: ["**/*.lock", "**/*.png"], include: [] };

    expect(filter.apply(mixed, lists).skipped).toEqual([
      { path: "bun.lock", rule: "lockfile" },
      { path: "logo.png", rule: "binary" },
      { path: "yarn.lock", rule: "lockfile" },
    ]);
  });

  test("include takes back a lockfile, a binary file and an ignore match, and nothing else", () => {
    const result = filter.apply(mixed, { ignore: ["vendor/**"], include: ["bun.lock", "**/*.png", "vendor/x.go"] });

    expect(result.skipped).toEqual([{ path: "yarn.lock", rule: "lockfile" }]);
    expect(result.files.map((file) => file.path)).toEqual(["bun.lock", "logo.png", "src/a.ts", "vendor/x.go"]);

    expect(result.patch).toBe(
      [textSection("bun.lock"), binarySection("logo.png"), textSection("src/a.ts"), textSection("vendor/x.go")].join(
        "",
      ),
    );
  });

  test("include is no list of the only files to review", () => {
    const result = filter.apply(mixed, { ignore: [], include: ["vendor/**"] });

    expect(result.files.map((file) => file.path)).toEqual(["src/a.ts", "vendor/x.go"]);
  });

  test("include of every path skips nothing", () => {
    expect(filter.apply(mixed, { ignore: ["**"], include: ["**"] })).toEqual({ ...mixed, skipped: [] });
  });

  test("ignore of every path skips every file and leaves an empty patch", () => {
    const result = filter.apply(mixed, { ignore: ["**"], include: [] });

    expect(result.files).toEqual([]);
    expect(result.patch).toBe("");

    expect(result.skipped.map((file) => file.path)).toEqual([
      "bun.lock",
      "logo.png",
      "src/a.ts",
      "vendor/x.go",
      "yarn.lock",
    ]);

    expect(result.skipped[2]).toEqual({ path: "src/a.ts", rule: "ignore", pattern: "**" });
  });

  test("a renamed file is matched by its new path", () => {
    const out: DiffResult = {
      files: [{ status: "renamed", path: "src/client.ts", oldPath: "generated/client.ts" }],
      patch: renameSection("generated/client.ts", "src/client.ts"),
    };

    const into: DiffResult = {
      files: [{ status: "renamed", path: "generated/client.ts", oldPath: "src/client.ts" }],
      patch: renameSection("src/client.ts", "generated/client.ts"),
    };

    expect(filter.apply(out, NO_LISTS)).toEqual({ ...out, skipped: [] });

    expect(filter.apply(into, NO_LISTS)).toEqual({
      files: [],
      patch: "",
      skipped: [{ path: "generated/client.ts", rule: "generated" }],
    });
  });

  test("a deleted file is matched by its old path", () => {
    const diff: DiffResult = {
      files: [
        { status: "deleted", path: "bun.lock" },
        { status: "deleted", path: "src/gone.ts" },
      ],
      patch: deletedSection("bun.lock") + deletedSection("src/gone.ts"),
    };

    expect(filter.apply(diff, NO_LISTS)).toEqual({
      files: [{ status: "deleted", path: "src/gone.ts" }],
      patch: deletedSection("src/gone.ts"),
      skipped: [{ path: "bun.lock", rule: "lockfile" }],
    });
  });

  test("a type change with two sections loses both", () => {
    const diff: DiffResult = {
      files: [
        { status: "modified", path: "keep.ts" },
        { status: "type_changed", path: "kind.snap" },
      ],
      patch: [textSection("keep.ts"), deletedSection("kind.snap"), linkSection("kind.snap", "keep.ts")].join(""),
    };

    const result = filter.apply(diff, NO_LISTS);

    expect(result.skipped).toEqual([{ path: "kind.snap", rule: "snapshot" }]);
    expect(result.patch).toBe(textSection("keep.ts"));
    expect(filter.apply(diff, { ignore: [], include: ["kind.snap"] }).patch).toBe(diff.patch);
  });

  test("the cut patch is the kept sections joined, in the patch's order", () => {
    const paths = ["a.ts", "b.lock", "c.ts", "d.min.js", "e/generated/f.ts", "g.ts"];

    expect(filter.apply(textDiff(paths), NO_LISTS).patch).toBe(
      [textSection("a.ts"), textSection("c.ts"), textSection("g.ts")].join(""),
    );
  });

  test("the skipped files are sorted by path, whatever the order of the diff", () => {
    const result = filter.apply(textDiff(["z.lock", "m.snap", "a.min.css"]), NO_LISTS);

    expect(result.skipped.map((file) => file.path)).toEqual(["a.min.css", "m.snap", "z.lock"]);
  });

  test("a file is binary by git's line before its hunks, not by the same words in a hunk", () => {
    const words = textSection("notes.txt").replace("+new\n", "+Binary files a and b differ\n");

    const diff: DiffResult = {
      files: [
        { status: "modified", path: "logo.png" },
        { status: "modified", path: "notes.txt" },
      ],
      patch: binarySection("logo.png") + words,
    };

    expect(filter.apply(diff, NO_LISTS)).toEqual({
      files: [{ status: "modified", path: "notes.txt" }],
      patch: words,
      skipped: [{ path: "logo.png", rule: "binary" }],
    });
  });

  test("an ignore glob is matched against the path from the repository root", () => {
    const paths = ["a/docs/x.md", "a/notes.txt", "docs/x.md", "notes.txt", "src/keep.ts"];
    const result = filter.apply(textDiff(paths), { ignore: ["**/*.txt", "docs/**"], include: [] });

    expect(result.skipped).toEqual([
      { path: "a/notes.txt", rule: "ignore", pattern: "**/*.txt" },
      { path: "docs/x.md", rule: "ignore", pattern: "docs/**" },
      { path: "notes.txt", rule: "ignore", pattern: "**/*.txt" },
    ]);

    expect(result.files.map((file) => file.path)).toEqual(["a/docs/x.md", "src/keep.ts"]);
  });

  test("a patch section of a file the diff does not list is refused", () => {
    const diff: DiffResult = {
      files: [{ status: "modified", path: "a.ts" }],
      patch: textSection("a.ts") + textSection("b.ts"),
    };

    expect(() => filter.apply(diff, NO_LISTS)).toThrow(
      'the patch has a section for "b.ts", which is not a changed file',
    );
  });
});

describe("change filter on a diff of git", () => {
  test("drops the mechanical and the ignored files from the list and the patch, and keeps renames and unusual names", async () => {
    const dir = repo("kerpeten-change-diff-");

    write(dir, {
      "src/a.ts": "one\ntwo\n",
      "old name.ts": "keep 1\nkeep 2\n",
      "gone.ts": "bye\n",
      "yarn.lock": "v1\n",
    });

    const base = commit(dir, "base");

    write(dir, {
      "src/a.ts": "one\ntwo changed\n",
      'naïve "q".ts': "new\nfile\n",
      "bin.dat": new Uint8Array([0, 1, 2, 3]),
      "docs/x.md": "doc\n",
      "yarn.lock": "v2\n",
    });

    sh(dir, ["mv", "old name.ts", "new name.ts"]);
    rmSync(`${dir}/gone.ts`);

    const head = commit(dir, "feature");
    const full = await diffOf(dir, base, head);
    const result = filter.apply(full, { ignore: ["docs/**", "*.lock"], include: [] });

    expect(changedPaths(result.files)).toEqual(["gone.ts", 'naïve "q".ts', "new name.ts", "src/a.ts"]);

    expect(result.skipped).toEqual([
      { path: "bin.dat", rule: "binary" },
      { path: "docs/x.md", rule: "ignore", pattern: "docs/**" },
      { path: "yarn.lock", rule: "lockfile" },
    ]);

    expect(result.patch).not.toContain("yarn.lock");
    expect(result.patch).not.toContain("bin.dat");
    expect(result.patch).not.toContain("docs/x.md");
    expect(result.patch).toContain("rename from old name.ts");
    expect(result.patch).toContain("+++ b/src/a.ts");
    expect(result.patch).toContain("--- a/gone.ts");
    expect(result.patch).toContain('+++ "b/naïve \\"q\\".ts"');

    const kept = new Set(result.files.map((file) => file.path));

    expect(result.patch).toBe(
      new Patch(full.patch)
        .sections()
        .filter((section) => kept.has(section.path))
        .map((section) => section.text)
        .join(""),
    );

    const none = filter.apply(full, { ignore: ["**"], include: [] });

    expect(none.files).toEqual([]);
    expect(none.patch).toBe("");
    expect(none.skipped.length).toBe(full.files.length);
    expect(filter.apply(full, { ignore: ["**"], include: ["**"] })).toEqual({ ...full, skipped: [] });
  });

  test("drops every section of an ignored type change, mode change or empty file", async () => {
    const dir = repo("kerpeten-change-kinds-");

    write(dir, { "kind.gen": "x\n", "mode.gen": "m\n", "keep.ts": "k\n" });

    const from = commit(dir, "base");

    rmSync(`${dir}/kind.gen`);
    symlinkSync("keep.ts", `${dir}/kind.gen`);
    chmodSync(`${dir}/mode.gen`, 0o755);
    write(dir, { "empty.gen": "", "keep.ts": "k2\n" });

    const to = commit(dir, "kinds");
    const full = await diffOf(dir, from, to);

    expect(full.patch.match(/^diff --git a\/kind\.gen/gm)?.length).toBe(2);
    expect(filter.apply(full, NO_LISTS)).toEqual({ ...full, skipped: [] });

    const result = filter.apply(full, { ignore: ["*.gen"], include: [] });

    expect(changedPaths(result.files)).toEqual(["keep.ts"]);
    expect(result.patch.startsWith("diff --git a/keep.ts b/keep.ts\n")).toBe(true);
    expect(result.patch).not.toContain(".gen");

    expect(result.skipped).toEqual([
      { path: "empty.gen", rule: "ignore", pattern: "*.gen" },
      { path: "kind.gen", rule: "ignore", pattern: "*.gen" },
      { path: "mode.gen", rule: "ignore", pattern: "*.gen" },
    ]);
  });

  test("keeps an ignored submodule out of the patch when diff.submodule is log", async () => {
    const dir = repo("kerpeten-change-submodule-");
    const from = submoduleCommit(dir, "one\n", "1".repeat(40));
    const to = submoduleCommit(dir, "two\n", "2".repeat(40));

    sh(dir, ["config", "diff.submodule", "log"]);

    const full = await diffOf(dir, from, to);
    const result = filter.apply(full, { ignore: ["vendor/**"], include: [] });

    expect(result.files.map((file) => file.path)).toEqual(["a.ts"]);
    expect(result.skipped).toEqual([{ path: "vendor/x", rule: "ignore", pattern: "vendor/**" }]);
    expect(result.patch).not.toContain("vendor/x");
    expect(result.patch).not.toContain("Submodule");
    expect(result.patch.startsWith("diff --git a/a.ts b/a.ts\n")).toBe(true);
    expect(filter.apply(full, { ignore: ["vendor/**", "a.ts"], include: [] }).patch).toBe("");
    expect(filter.apply(full, NO_LISTS)).toEqual({ ...full, skipped: [] });
  });

  test("a file with a NUL byte is skipped as binary; a text file that holds git's words for one is reviewed", async () => {
    const dir = repo("kerpeten-change-binary-");

    write(dir, { "notes.txt": "one\n", "old.dat": new Uint8Array([7, 0, 7]) });

    const base = commit(dir, "base");

    write(dir, {
      "blob.dat": new Uint8Array([1, 2, 0, 3]),
      "old.dat": new Uint8Array([7, 0, 8]),
      "notes.txt": "one\nBinary files a/blob.dat and b/blob.dat differ\n",
      "words.txt": "Binary files /dev/null and b/words.txt differ\n",
    });

    const head = commit(dir, "change");
    const diff = await diffOf(dir, base, head);
    const result = filter.apply(diff, NO_LISTS);

    expect(result.skipped).toEqual([
      { path: "blob.dat", rule: "binary" },
      { path: "old.dat", rule: "binary" },
    ]);

    expect(changedPaths(result.files)).toEqual(["notes.txt", "words.txt"]);
    expect(result.patch).toContain("+Binary files a/blob.dat and b/blob.dat differ\n");
    expect(result.patch).toContain("+Binary files /dev/null and b/words.txt differ\n");
    expect(result.patch).not.toContain("\nBinary files ");
    expect(new Patch(result.patch).sections().map((section) => section.path)).toEqual(["notes.txt", "words.txt"]);

    const included = filter.apply(diff, { ignore: [], include: ["*.dat"] });

    expect(included.skipped).toEqual([]);
    expect(included.patch).toBe(diff.patch);
  });
});
