import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { GitDiff } from "../../../src/capability/git/GitDiff.ts";
import { Patch } from "../../../src/capability/git/Patch.ts";
import type { ChangedFile, DiffResult } from "../../../src/capability/git/types/git.ts";
import { ChangeFilter } from "../../../src/layer/change/ChangeFilter.ts";
import { ChangeGrouper } from "../../../src/layer/change/ChangeGrouper.ts";
import { ChangeGroupLimits } from "../../../src/layer/change/ChangeGroupLimits.ts";
import { TestFiles } from "../../../src/layer/change/TestFiles.ts";
import type { DiffGroup, DiffGroups } from "../../../src/layer/change/types/group.ts";
import { runComponent } from "../../app/app-utils.ts";
import { commit, sh, tempRepo, write } from "../../capability/git/git-utils.ts";
import { component } from "../../harnesses/harnesses-utils.ts";
import {
  addedDiff,
  addedSection,
  deletedSection,
  linkSection,
  NO_LISTS,
  renameSection,
  textDiff,
  textSection,
} from "./change-utils.ts";

const grouper = await component(ChangeGrouper, [ChangeGrouper]);

const filter = await component(ChangeFilter, [ChangeFilter]);

const WIDE = { budgetChars: ChangeGroupLimits.BUDGET_CHARS, limitChars: 400_000 };

const dirs: string[] = [];

afterEach(() => {
  mock.restore();

  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function paths(groups: readonly DiffGroup[]): string[][] {
  return groups.map((group) => group.files.map((file) => file.path));
}

function size(path: string, lines: number): number {
  return addedSection(path, lines).length;
}

function seeded(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;

    return state / 2_147_483_648;
  };
}

function randomDiff(random: () => number): DiffResult {
  const folders = ["src", "src/a", "src/a/b", "lib", "test", "tests/unit", "docs", "src/__tests__", ""];
  const names = ["x.ts", "y.go", "y_test.go", "z.test.ts", "w.py", "test_w.py", "README.md", "a", "b.rs"];
  const count = 1 + Math.floor(random() * 40);
  const files: Record<string, number> = {};

  for (let index = 0; index < count; index++) {
    const folder = folders[Math.floor(random() * folders.length)] ?? "";
    const name = `${index}-${names[Math.floor(random() * names.length)] ?? "x.ts"}`;
    const path = folder === "" ? name : `${folder}/${name}`;

    files[path] = Math.floor(random() * (random() < 0.1 ? 400 : 40));
  }

  return addedDiff(files);
}

function allGroups(groups: DiffGroups): DiffGroup[] {
  return [...groups.code, ...groups.tests];
}

describe("change grouper", () => {
  test("a diff under the budget is one code group with the diff's own patch", () => {
    const diff = textDiff(["src/b.ts", "src/a.ts", "README.md"]);
    const groups = grouper.group(diff, [], WIDE);

    expect(groups.tests).toEqual([]);

    expect(groups.code).toEqual([
      {
        files: [
          { status: "modified", path: "README.md" },
          { status: "modified", path: "src/a.ts" },
          { status: "modified", path: "src/b.ts" },
        ],
        patch: diff.patch,
        chars: diff.patch.length,
        fit: "within_budget",
      },
    ]);
  });

  test("a diff under the budget with tests is one code group and one test group", () => {
    const diff = textDiff(["src/a.ts", "src/a.test.ts", "test/b.ts", "src/c.ts"]);
    const groups = grouper.group(diff, [], WIDE);

    expect(paths(groups.code)).toEqual([["src/a.ts", "src/c.ts"]]);
    expect(paths(groups.tests)).toEqual([["src/a.test.ts", "test/b.ts"]]);
    expect(groups.code[0]?.patch).toBe([textSection("src/a.ts"), textSection("src/c.ts")].join(""));
    expect(groups.tests[0]?.patch).toBe([textSection("src/a.test.ts"), textSection("test/b.ts")].join(""));
    expect(groups.tests[0]?.fit).toBe("within_budget");
  });

  test("a diff of tests alone has no code group", () => {
    expect(grouper.group(textDiff(["test/a.ts"]), [], WIDE)).toMatchObject({
      code: [],
      tests: [{ fit: "within_budget" }],
    });
  });

  test("an empty diff has no group", () => {
    expect(grouper.group({ files: [], patch: "" }, [], WIDE)).toEqual({ code: [], tests: [] });
  });

  test("the project's test globs add to the built-in ones", () => {
    const diff = textDiff(["e2e/login.ts", "src/a.ts", "test/b.ts"]);
    const groups = grouper.group(diff, ["e2e/**"], WIDE);

    expect(paths(groups.code)).toEqual([["src/a.ts"]]);
    expect(paths(groups.tests)).toEqual([["e2e/login.ts", "test/b.ts"]]);
    expect(paths(grouper.group(diff, [], WIDE).code)).toEqual([["e2e/login.ts", "src/a.ts"]]);
  });

  test("files are filled in folder order up to the budget", () => {
    const diff = addedDiff({ "src/z.ts": 10, "src/a/x.ts": 10, "src/index.ts": 10, "lib/b.ts": 10, "src/a.ts": 10 });
    const one = size("src/a.ts", 10);
    const groups = grouper.group(diff, [], { budgetChars: one * 2 + 20, limitChars: 400_000 });

    expect(paths(groups.code)).toEqual([["lib/b.ts", "src/a.ts"], ["src/index.ts", "src/z.ts"], ["src/a/x.ts"]]);

    for (const group of groups.code) expect(group.fit).toBe("within_budget");
  });

  test("a group may reach the budget exactly", () => {
    const diff = addedDiff({ "a.ts": 3, "b.ts": 3, "c.ts": 3 });
    const budget = size("a.ts", 3) + size("b.ts", 3);
    const groups = grouper.group(diff, [], { budgetChars: budget, limitChars: budget });

    expect(paths(groups.code)).toEqual([["a.ts", "b.ts"], ["c.ts"]]);
    expect(groups.code[0]?.chars).toBe(budget);
  });

  test("a file over the budget closes the open group and has a group of its own", () => {
    const diff = addedDiff({ "a.ts": 2, "b.ts": 2, "c.ts": 50, "d.ts": 2, "e.ts": 2 });
    const budget = size("a.ts", 2) * 3;
    const groups = grouper.group(diff, [], { budgetChars: budget, limitChars: 400_000 });

    expect(paths(groups.code)).toEqual([["a.ts", "b.ts"], ["c.ts"], ["d.ts", "e.ts"]]);
    expect(groups.code.map((group) => group.fit)).toEqual(["within_budget", "over_budget", "within_budget"]);
    expect(groups.code[1]?.chars).toBe(size("c.ts", 50));
    expect(groups.code[1]?.patch).toBe(addedSection("c.ts", 50));
  });

  test("a file over the reviewer's input limit is marked over_limit with its size", () => {
    const diff = addedDiff({ "big.ts": 100, "huge.ts": 400, "small.ts": 1 });
    const limit = size("big.ts", 100);
    const groups = grouper.group(diff, [], { budgetChars: size("small.ts", 1), limitChars: limit });

    expect(groups.code.map((group) => [group.files[0]?.path, group.fit, group.chars])).toEqual([
      ["big.ts", "over_budget", limit],
      ["huge.ts", "over_limit", size("huge.ts", 400)],
      ["small.ts", "within_budget", size("small.ts", 1)],
    ]);
  });

  test("parses the patch once, however many groups it makes", () => {
    const diff = addedDiff({ "a.ts": 2, "b.ts": 2, "c.ts": 2, "d.ts": 2, "test/e.ts": 2, "test/f.ts": 2 });
    const parsed = spyOn(Patch.prototype, "sections");
    const groups = grouper.group(diff, [], { budgetChars: size("a.ts", 2), limitChars: 400_000 });

    expect(paths(groups.code)).toEqual([["a.ts"], ["b.ts"], ["c.ts"], ["d.ts"]]);
    expect(paths(groups.tests)).toEqual([["test/e.ts"], ["test/f.ts"]]);
    expect(groups.code[2]?.patch).toBe(addedSection("c.ts", 2));
    expect(groups.tests[1]?.patch).toBe(addedSection("test/f.ts", 2));
    expect(parsed).toHaveBeenCalledTimes(1);
  });

  test("a type change keeps both of its sections in one group", () => {
    const diff: DiffResult = {
      files: [
        { status: "modified", path: "a.ts" },
        { status: "type_changed", path: "kind.ts" },
        { status: "modified", path: "z.ts" },
      ],
      patch: [textSection("a.ts"), deletedSection("kind.ts"), linkSection("kind.ts", "a.ts"), textSection("z.ts")].join(
        "",
      ),
    };

    const kind = deletedSection("kind.ts").length + linkSection("kind.ts", "a.ts").length;
    const groups = grouper.group(diff, [], { budgetChars: kind, limitChars: kind });

    expect(paths(groups.code)).toEqual([["a.ts"], ["kind.ts"], ["z.ts"]]);
    expect(groups.code[1]?.patch).toBe(deletedSection("kind.ts") + linkSection("kind.ts", "a.ts"));
    expect(groups.code[1]?.chars).toBe(kind);
  });

  test("a renamed file is grouped by its new path and a deleted one by its old path", () => {
    const diff: DiffResult = {
      files: [
        { status: "renamed", path: "test/new.ts", oldPath: "src/old.ts" },
        { status: "deleted", path: "test/gone.ts" },
        { status: "renamed", path: "src/moved.ts", oldPath: "test/moved.ts" },
      ],
      patch: [
        renameSection("src/old.ts", "test/new.ts"),
        deletedSection("test/gone.ts"),
        renameSection("test/moved.ts", "src/moved.ts"),
      ].join(""),
    };

    const groups = grouper.group(diff, [], WIDE);

    expect(paths(groups.code)).toEqual([["src/moved.ts"]]);
    expect(paths(groups.tests)).toEqual([["test/gone.ts", "test/new.ts"]]);
  });

  test("a listed file without a patch section is still in a group", () => {
    const diff: DiffResult = {
      files: [
        { status: "modified", path: "a.ts" },
        { status: "modified", path: "b.ts" },
      ],
      patch: textSection("b.ts"),
    };

    const groups = grouper.group(diff, [], WIDE);

    expect(paths(groups.code)).toEqual([["a.ts", "b.ts"]]);
    expect(groups.code[0]?.chars).toBe(textSection("b.ts").length);
  });

  test("a patch section of a file the diff does not list is refused", () => {
    const diff: DiffResult = { files: [{ status: "modified", path: "a.ts" }], patch: textSection("b.ts") };

    expect(() => grouper.group(diff, [], WIDE)).toThrow(
      'the patch has a section for "b.ts", which is not a changed file',
    );
  });

  test("refuses a budget that is no whole number above 0 and a limit below the budget", () => {
    const diff = textDiff(["a.ts"]);

    expect(() => grouper.group(diff, [], { budgetChars: 0, limitChars: 10 })).toThrow("group budget");
    expect(() => grouper.group(diff, [], { budgetChars: 1.5, limitChars: 10 })).toThrow("group budget");
    expect(() => grouper.group(diff, [], { budgetChars: 10, limitChars: 9 })).toThrow("input limit");
  });

  test("the same diff always gives the same groups, whatever order it lists its files in", () => {
    const diff = addedDiff({ "src/b.ts": 5, "test/a.ts": 5, "src/a/c.ts": 5, "lib/d.ts": 5, "src/e.test.ts": 5 });
    const limits = { budgetChars: size("src/b.ts", 5) * 2, limitChars: 400_000 };
    const first = grouper.group(diff, [], limits);

    expect(grouper.group(diff, [], limits)).toEqual(first);
    expect(grouper.group({ ...diff, files: [...diff.files].reverse() }, [], limits)).toEqual(first);
  });
});

describe("folder order", () => {
  test("puts the files of a folder before its subfolders and keeps every folder together", () => {
    const diff = textDiff(["src/a/x.ts", "src/z.ts", "lib/b.ts", "src/a.ts", "src/a-b/y.ts", "src/a0.ts", "a", "a/b"]);

    expect(paths(grouper.group(diff, [], WIDE).code)).toEqual([
      ["a", "a/b", "lib/b.ts", "src/a.ts", "src/a0.ts", "src/z.ts", "src/a/x.ts", "src/a-b/y.ts"],
    ]);
  });
});

describe("every file in exactly one group", () => {
  test("holds for many random diffs, and no group of several files is over the budget", () => {
    const random = seeded(47);
    const testFiles = new TestFiles(["docs/**"]);

    for (let round = 0; round < 300; round++) {
      const diff = randomDiff(random);
      const budgetChars = 200 + Math.floor(random() * 3000);
      const limits = { budgetChars, limitChars: budgetChars * 4 };
      const groups = grouper.group(diff, ["docs/**"], limits);
      const grouped: ChangedFile[] = allGroups(groups).flatMap((group) => group.files);

      expect(grouped.length).toBe(diff.files.length);
      expect(new Set(grouped).size).toBe(diff.files.length);

      for (const file of diff.files) expect(grouped).toContain(file);

      const sections = allGroups(groups)
        .flatMap((group) => new Patch(group.patch).sections())
        .map((section) => section.text)
        .sort();

      expect(sections).toEqual(
        new Patch(diff.patch)
          .sections()
          .map((section) => section.text)
          .sort(),
      );

      for (const group of allGroups(groups)) {
        expect(group.chars).toBe(group.patch.length);

        if (group.files.length > 1) expect(group.chars).toBeLessThanOrEqual(budgetChars);

        const expected =
          group.chars <= budgetChars
            ? "within_budget"
            : group.chars <= limits.limitChars
              ? "over_budget"
              : "over_limit";

        expect(group.fit).toBe(expected);
      }

      for (const group of groups.tests) {
        for (const file of group.files) expect(testFiles.has(file.path)).toBe(true);
      }
    }
  });

  test("holds for a real diff after the change filter", async () => {
    const dir = tempRepo("kerpeten-groups-");

    dirs.push(dir);

    write(dir, {
      "src/a.ts": "one\n",
      "old name.ts": "x\n",
      "gone.ts": "bye\n",
      "bun.lock": "v1\n",
      "test/keep.ts": "k\n",
    });

    const base = commit(dir, "base");

    write(dir, {
      "src/a.ts": "one\ntwo\n",
      "src/a.test.ts": "test\n",
      'naïve "q".ts': "new\n",
      "tests/b.py": "b\n",
      "pkg/x_test.go": "x\n",
      "bun.lock": "v2\n",
    });

    sh(dir, ["mv", "old name.ts", "test/new name.ts"]);
    rmSync(`${dir}/gone.ts`);

    const head = commit(dir, "feature");
    const full = await (await runComponent(GitDiff, { repo: dir })).between(base, head);
    const change = filter.apply(full, NO_LISTS);
    const groups = grouper.group(change, [], WIDE);

    expect(paths(groups.code)).toEqual([["gone.ts", 'naïve "q".ts', "src/a.ts"]]);
    expect(paths(groups.tests)).toEqual([["pkg/x_test.go", "src/a.test.ts", "test/new name.ts", "tests/b.py"]]);

    const joined = allGroups(groups)
      .flatMap((group) => new Patch(group.patch).sections())
      .map((section) => section.text)
      .sort();

    expect(joined).toEqual(
      new Patch(change.patch)
        .sections()
        .map((section) => section.text)
        .sort(),
    );
  });
});
