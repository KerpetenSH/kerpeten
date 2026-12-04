import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, rmSync, symlinkSync } from "node:fs";
import { Git } from "../../../src/capability/git/Git.ts";
import { GitDiff } from "../../../src/capability/git/GitDiff.ts";
import {
  assertRevision,
  changedPaths,
  isBinary,
  parseNameStatus,
  treeFilesOf,
  unquotePath,
} from "../../../src/capability/git/git-utils.ts";
import { Patch } from "../../../src/capability/git/Patch.ts";
import { runComponent } from "../../app/app-utils.ts";
import { commit, sh, submoduleCommit, tempRepo, write } from "./git-utils.ts";

const git = (dir: string) => runComponent(Git, { repo: dir });

const diff = (dir: string) => runComponent(GitDiff, { repo: dir });

const lines = (n: number, tag = "line") => `${Array.from({ length: n }, (_, i) => `${tag} ${i + 1}`).join("\n")}\n`;

let repo: string;
let base: string;
let head: string;
let mainTip: string;

beforeAll(() => {
  repo = tempRepo("kerpeten-git-");

  write(repo, {
    "src/a.ts": lines(30),
    "old name.ts": lines(10, "keep"),
    "gone.ts": "bye\n",
    "yarn.lock": "v1\n",
  });

  base = commit(repo, "base");
  sh(repo, ["checkout", "-q", "-b", "feature"]);

  const changed = lines(30).replace("line 5\n", "line 5 changed\nline 5b\n").replace("line 25\n", "");

  write(repo, {
    "src/a.ts": changed,
    'naïve "q".ts': "new\nfile\n",
    "bin.dat": new Uint8Array([0, 1, 2, 3]),
    "yarn.lock": "v2\n",
  });

  sh(repo, ["mv", "old name.ts", "new name.ts"]);
  rmSync(`${repo}/gone.ts`);
  head = commit(repo, "feature");
  sh(repo, ["checkout", "-q", "main"]);
  write(repo, { "other.ts": "x\n" });
  mainTip = commit(repo, "main moves on");
});

afterAll(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("refs", () => {
  test("merge-base is the fork point, not the target tip", async () => {
    expect(await (await git(repo)).mergeBase("main", "feature")).toBe(base);
    expect(await (await git(repo)).mergeBase(mainTip, head)).toBe(base);
  });

  test("resolves revisions to full commit ids", async () => {
    expect(await (await git(repo)).resolveCommit("feature")).toBe(head);
    expect(await (await git(repo)).resolveCommit(head.slice(0, 12))).toBe(head);
    await expect((await git(repo)).resolveCommit("no-such-branch")).rejects.toThrow();
  });

  test("refuses revisions that could be read as options or ranges", async () => {
    for (const bad of ["--output=/tmp/x", "-p", "a..b", "a b", "", "a\nb", "a;b"]) {
      expect(() => assertRevision(bad)).toThrow();
    }

    await expect((await git(repo)).mergeBase("--all", "main")).rejects.toThrow();
  });

  test("reports unrelated histories", async () => {
    sh(repo, ["checkout", "-q", "--orphan", "lonely"]);
    sh(repo, ["rm", "-rq", "--cached", "."]);

    const lonely = commit(repo, "lonely");

    sh(repo, ["checkout", "-q", "-f", "main"]);
    await expect((await git(repo)).mergeBase(lonely, head)).rejects.toThrow("no common ancestor");
  });
});

describe("ancestors", () => {
  test("a commit is an ancestor of a later commit of its branch and of itself", async () => {
    expect(await (await git(repo)).isAncestor(base, head)).toBe(true);
    expect(await (await git(repo)).isAncestor(base, mainTip)).toBe(true);
    expect(await (await git(repo)).isAncestor(head, head)).toBe(true);
  });

  test("a later commit and a commit of another branch are no ancestors", async () => {
    expect(await (await git(repo)).isAncestor(head, base)).toBe(false);
    expect(await (await git(repo)).isAncestor(mainTip, head)).toBe(false);
  });

  test("a commit that is not in the repository is an error of git, not a no", async () => {
    const unknown = "d".repeat(40);

    await expect((await git(repo)).isAncestor(unknown, head)).rejects.toThrow("git merge-base failed (exit 128)");
    await expect((await git(repo)).isAncestor(base, unknown)).rejects.toThrow("git merge-base failed (exit 128)");
  });

  test("takes commit ids only", async () => {
    await expect((await git(repo)).isAncestor("main", head)).rejects.toThrow("isAncestor takes commit ids");
    await expect((await git(repo)).isAncestor(base, "--all")).rejects.toThrow("isAncestor takes commit ids");
  });
});

describe("remotes", () => {
  test("gives the URL of the origin remote as git uses it, and none when the repository has no origin remote", async () => {
    const dir = tempRepo("kerpeten-git-remote-");

    try {
      expect(await (await git(dir)).originUrl()).toBeUndefined();

      sh(dir, ["remote", "add", "upstream", "https://gitlab.com/acme/shop.git"]);

      expect(await (await git(dir)).originUrl()).toBeUndefined();

      sh(dir, ["remote", "add", "origin", "work:acme/shop.git"]);

      expect(await (await git(dir)).originUrl()).toBe("work:acme/shop.git");

      sh(dir, ["config", "url.git@github.com:.insteadOf", "work:"]);

      expect(await (await git(dir)).originUrl()).toBe("git@github.com:acme/shop.git");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("diff", () => {
  test("lists every change with its status, renames and unusual names intact", async () => {
    const result = await (await diff(repo)).between(base, head);

    expect(result.files).toEqual([
      { status: "added", path: "bin.dat" },
      { status: "deleted", path: "gone.ts" },
      { status: "added", path: 'naïve "q".ts' },
      { status: "renamed", path: "new name.ts", oldPath: "old name.ts" },
      { status: "modified", path: "src/a.ts" },
      { status: "modified", path: "yarn.lock" },
    ]);
  });

  test("gives the whole patch, lockfiles and binary files included, and cuts it by the path of each section", async () => {
    const full = await (await diff(repo)).between(base, head);

    expect(new Patch(full.patch).filter((path) => changedPaths(full.files).includes(path))).toBe(full.patch);
    expect(new Patch(full.patch).filter(() => false)).toBe("");
    expect(full.patch).toContain("yarn.lock");
    expect(full.patch).toContain("Binary files /dev/null and b/bin.dat differ");

    const cut = new Patch(full.patch).filter((path) => !path.endsWith(".lock") && !path.endsWith(".dat"));

    expect(
      new Patch(cut)
        .sections()
        .map((section) => section.path)
        .sort(),
    ).toEqual(["gone.ts", 'naïve "q".ts', "new name.ts", "src/a.ts"]);

    expect(cut).not.toContain("yarn.lock");
    expect(cut).not.toContain("bin.dat");
    expect(cut).toContain("rename from old name.ts");
    expect(cut).toContain("+++ b/src/a.ts");
    expect(cut).toContain("--- a/gone.ts");
    expect(cut).toContain('+++ "b/naïve \\"q\\".ts"');
  });

  test("the sections of a patch are its files in order, each with its path, and together the whole patch", async () => {
    const full = await (await diff(repo)).between(base, head);
    const sections = new Patch(full.patch).sections();

    expect(sections.map((section) => section.path).sort()).toEqual(changedPaths(full.files));
    expect(sections.map((section) => section.path)).toContain("new name.ts");
    expect(sections.map((section) => section.path)).toContain("gone.ts");
    expect(sections.map((section) => section.path)).toContain('naïve "q".ts');
    expect(sections.every((section) => section.text.startsWith("diff --git "))).toBe(true);
    expect(sections.map((section) => section.text).join("")).toBe(full.patch);
    expect(new Patch("").sections()).toEqual([]);
  });

  test("tells a binary file by git's line before the hunks of its section", async () => {
    const full = await (await diff(repo)).between(base, head);
    const binary = new Patch(full.patch).sections().filter((section) => isBinary(section));

    expect(binary.map((section) => section.path)).toEqual(["bin.dat"]);

    const text = "diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1,2 @@\n one\n+Binary files a/y and b/y differ\n";

    expect(isBinary({ path: "x", text })).toBe(false);
    expect(isBinary({ path: "x", text: text.replace(" one\n+", " one\n") })).toBe(false);
    expect(isBinary({ path: "y", text: "diff --git a/y b/y\nBinary files a/y and b/y differ\n" })).toBe(true);
  });

  test("a type change has two sections under one path, and a mode change and an empty file have one without a hunk", async () => {
    const other = tempRepo("kerpeten-git-kinds-");

    try {
      write(other, { "kind.gen": "x\n", "mode.gen": "m\n", "keep.ts": "k\n" });

      const from = commit(other, "base");

      rmSync(`${other}/kind.gen`);
      symlinkSync("keep.ts", `${other}/kind.gen`);
      chmodSync(`${other}/mode.gen`, 0o755);
      write(other, { "empty.gen": "", "keep.ts": "k2\n" });

      const to = commit(other, "kinds");
      const full = await (await diff(other)).between(from, to);

      expect(changedPaths(full.files)).toEqual(["empty.gen", "keep.ts", "kind.gen", "mode.gen"]);
      expect(full.patch.match(/^diff --git a\/kind\.gen/gm)?.length).toBe(2);

      expect(new Patch(full.patch).filter((path) => changedPaths(full.files).includes(path))).toBe(full.patch);

      expect(new Patch(full.patch).filter(() => false)).toBe("");

      const cut = new Patch(full.patch).filter((path) => !path.endsWith(".gen"));

      expect(cut.startsWith("diff --git a/keep.ts b/keep.ts\n")).toBe(true);
      expect(cut).not.toContain(".gen");
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  test("reads a blank context line when diff.suppressBlankEmpty is set", async () => {
    const other = tempRepo("kerpeten-git-blank-");

    try {
      write(other, { "x.txt": "a\n\nb\n" });

      const from = commit(other, "base");

      write(other, { "x.txt": "a\n\nc\n" });

      const to = commit(other, "change");

      sh(other, ["config", "diff.suppressBlankEmpty", "true"]);

      const result = await (await diff(other)).between(from, to);

      expect(result.patch).toContain("@@ -1,3 +1,3 @@\n a\n \n-b\n+c\n");
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  test("a changed submodule has a section of its own under its path, also when diff.submodule is log", async () => {
    const other = tempRepo("kerpeten-git-submodule-");

    try {
      const from = submoduleCommit(other, "one\n", "1".repeat(40));
      const to = submoduleCommit(other, "two\n", "2".repeat(40));

      sh(other, ["config", "diff.submodule", "log"]);

      const result = await (await diff(other)).between(from, to);

      expect(result.files.map((file) => file.path)).toEqual(["a.ts", "vendor/x"]);
      expect(new Patch(result.patch).sections().map((section) => section.path)).toEqual(["a.ts", "vendor/x"]);
      expect(result.patch).not.toContain("Submodule");
      expect(result.patch).toContain(`+Subproject commit ${"2".repeat(40)}`);

      const cut = new Patch(result.patch).filter((path) => path !== "vendor/x");

      expect(cut.startsWith("diff --git a/a.ts b/a.ts\n")).toBe(true);
      expect(cut).not.toContain("vendor/x");
      expect(new Patch(result.patch).filter(() => false)).toBe("");
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  test("keeps the patch section of a quoted path with a character outside the BMP", async () => {
    const other = tempRepo("kerpeten-git-astral-");

    try {
      const start = commit(other, "start");

      write(other, { 'emoji 😀 "q".ts': "one\ntwo\n" });

      const end = commit(other, "emoji");
      const result = await (await diff(other)).between(start, end);

      expect(changedPaths(result.files)).toEqual(['emoji 😀 "q".ts']);
      expect(result.patch).toContain('+++ "b/emoji 😀 \\"q\\".ts"');
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  test("ignores user diff settings that would change the output", async () => {
    const expected = (await (await diff(repo)).between(base, head)).patch;

    sh(repo, ["config", "diff.noprefix", "true"]);
    sh(repo, ["config", "diff.mnemonicPrefix", "true"]);
    sh(repo, ["config", "core.quotepath", "true"]);
    sh(repo, ["config", "diff.context", "10"]);
    sh(repo, ["config", "color.diff", "always"]);
    sh(repo, ["config", "diff.suppressBlankEmpty", "true"]);

    try {
      const result = await (await diff(repo)).between(base, head);

      expect(result.patch).toBe(expected);
    } finally {
      for (const key of [
        "diff.noprefix",
        "diff.mnemonicPrefix",
        "core.quotepath",
        "diff.context",
        "color.diff",
        "diff.suppressBlankEmpty",
      ]) {
        sh(repo, ["config", "--unset", key]);
      }
    }
  });
});

describe("tree", () => {
  test("lists every entry below a folder of a commit with its kind and size, and none of another folder", async () => {
    const other = tempRepo("kerpeten-git-tree-");

    try {
      write(other, {
        "docs/skills/x/SKILL.md": "skill x\n",
        "docs/skills/x/ref/deep.md": "deeper\n",
        "docs/skills/top.md": "",
        "docs/skills-other/y.md": "y\n",
        ":(top)docs/z.md": "z\n",
        "a*b/c.md": "c\n",
        "axb/c.md": "other\n",
      });

      symlinkSync("SKILL.md", `${other}/docs/skills/x/link.md`);
      sh(other, ["add", "-A"]);
      sh(other, ["update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},docs/skills/x/vendor`]);

      sh(other, ["commit", "-q", "-m", "skills"]);

      const first = sh(other, ["rev-parse", "HEAD"]);

      write(other, { "docs/skills/x/SKILL.md": "skill x, edited\n" });
      sh(other, ["add", "docs/skills/x/SKILL.md"]);
      sh(other, ["commit", "-q", "-m", "edit"]);

      const second = sh(other, ["rev-parse", "HEAD"]);
      const reader = await git(other);

      expect(await reader.treeFiles(first, "docs/skills")).toEqual([
        { path: "docs/skills/top.md", kind: "file", size: 0 },
        { path: "docs/skills/x/SKILL.md", kind: "file", size: 8 },
        { path: "docs/skills/x/link.md", kind: "link", size: 8 },
        { path: "docs/skills/x/ref/deep.md", kind: "file", size: 7 },
        { path: "docs/skills/x/vendor", kind: "other", size: 0 },
      ]);

      expect((await reader.treeFiles(second, "docs/skills")).map((file) => [file.path, file.size])).toContainEqual([
        "docs/skills/x/SKILL.md",
        16,
      ]);

      expect(await reader.treeFiles(first, "docs/skills/x/ref")).toEqual([
        { path: "docs/skills/x/ref/deep.md", kind: "file", size: 7 },
      ]);

      expect(await reader.treeFiles(first, ":(top)docs")).toEqual([{ path: ":(top)docs/z.md", kind: "file", size: 2 }]);
      expect(await reader.treeFiles(first, "a*b")).toEqual([{ path: "a*b/c.md", kind: "file", size: 2 }]);
      expect(await reader.treeFiles(first, "no/such/folder")).toEqual([]);
      expect(await reader.treeFiles(first, "docs/skills/top.md")).toEqual([]);
      expect(await reader.treeFiles(first, "")).toEqual([]);
      await expect(reader.treeFiles("main", "docs/skills")).rejects.toThrow("treeFiles takes a commit id");
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });

  test("the entry of a path is taken as it is written, never as a pattern", async () => {
    const other = tempRepo("kerpeten-git-tree-");

    try {
      write(other, { ":(top)docs/z.md": "z\n", "docs/z.md": "plain\n" });

      const at = commit(other, "base");
      const reader = await git(other);

      const literal = sh(other, ["rev-parse", `${at}::(top)docs`]);

      expect(literal).not.toBe(sh(other, ["rev-parse", `${at}:docs`]));
      expect(await reader.treeEntry(at, ":(top)docs")).toEqual({ kind: "other", id: literal });
      expect((await reader.treeEntry(at, "docs/z.md"))?.kind).toBe("file");
      expect(await reader.treeEntry(at, ":(top)docs/missing")).toBeUndefined();
    } finally {
      rmSync(other, { recursive: true, force: true });
    }
  });
});

describe("treeFilesOf", () => {
  test("reads each record of git ls-tree -r -l -z, and takes the empty record after the last one", () => {
    const out = `100644 blob ${"a".repeat(40)}       2\tdocs/a.md\x00160000 commit ${"b".repeat(40)}       -\tvendor/x\x00`;

    expect(treeFilesOf(out)).toEqual([
      { path: "docs/a.md", kind: "file", size: 2 },
      { path: "vendor/x", kind: "other", size: 0 },
    ]);

    expect(treeFilesOf("")).toEqual([]);
  });

  test("a record that does not have the form of that output throws, and no entry is dropped", () => {
    const good = `100644 blob ${"a".repeat(40)}       2\tdocs/a.md`;

    expect(() => treeFilesOf(`${good}\x00not a record\x00`)).toThrow("unexpected git ls-tree entry not a record");
    expect(() => treeFilesOf(`100644 blob ${"a".repeat(40)}\tdocs/a.md\x00`)).toThrow("unexpected git ls-tree entry");

    expect(() => treeFilesOf(`100644 blob ${"a".repeat(40)} many\tdocs/a.md\x00`)).toThrow(
      "unexpected git ls-tree entry",
    );
  });
});

describe("environment", () => {
  test("git runs with the caller's environment, so HOME reaches its child processes", async () => {
    const home = Bun.env.HOME ?? "";
    const result = await (await git(repo)).run(["-c", 'alias.home=!printf %s "$HOME"', "home"]);

    expect(home).not.toBe("");

    expect({ exitCode: result.exitCode, stdout: result.stdout.toString("utf8") }).toEqual({
      exitCode: 0,
      stdout: home,
    });
  });
});

describe("diff parsing", () => {
  test("refuses a truncated or malformed hunk", () => {
    expect(() => new Patch("diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,3 +1,3 @@\n a\n").assertComplete()).toThrow(
      "diff ended inside a hunk",
    );

    expect(() => new Patch("@@ -1,2 +1,2 @@\n a\nX\n").assertComplete()).toThrow("unexpected line inside a hunk");
    expect(() => new Patch("@@ -1,x +1 @@\n").assertComplete()).toThrow("malformed hunk header");

    expect(() =>
      new Patch("@@ -1,2 +1,2 @@\n a\n-b\n+c\n\\ No newline at end of file\n").assertComplete(),
    ).not.toThrow();

    expect(() => new Patch("").assertComplete()).not.toThrow();
  });

  test("unquotes C-style quoted paths", () => {
    expect(unquotePath('"b/na\\303\\257ve \\"q\\".ts"')).toBe('b/naïve "q".ts');
    expect(unquotePath('"b/tab\\there"')).toBe("b/tab\there");
    expect(unquotePath("b/plain")).toBe("b/plain");
    expect(() => unquotePath('"b/bad\\x"')).toThrow();
  });

  test("keeps a character outside the BMP intact in a quoted path", () => {
    expect(unquotePath('"b/\\"q\\" 😀.ts"')).toBe('b/"q" 😀.ts');
    expect(unquotePath('"b/😀\\t\\360\\237\\230\\200"')).toBe("b/😀\t😀");
  });

  test("parses name-status records including renames", () => {
    expect(parseNameStatus("M\0a\0R087\0b\0c\0D\0d\0")).toEqual([
      { status: "modified", path: "a" },
      { status: "renamed", path: "c", oldPath: "b" },
      { status: "deleted", path: "d" },
    ]);

    expect(() => parseNameStatus("X\0a\0")).toThrow();
    expect(() => parseNameStatus("R100\0a\0")).toThrow();
  });
});
