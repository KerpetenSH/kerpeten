import { describe, expect, test } from "bun:test";
import { ChangeFilter } from "../../../src/layer/change/ChangeFilter.ts";
import { MechanicalFiles } from "../../../src/layer/change/MechanicalFiles.ts";
import { component } from "../../harnesses/harnesses-utils.ts";
import { NO_LISTS, textDiff } from "./change-utils.ts";

const filter = await component(ChangeFilter, [ChangeFilter]);

const LOCKFILES = [
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lock",
  "bun.lockb",
  "Cargo.lock",
  "go.sum",
  "go.work.sum",
  "Gemfile.lock",
  "composer.lock",
  "poetry.lock",
  "Pipfile.lock",
  "uv.lock",
  "deno.lock",
  "flake.lock",
  "packages.lock.json",
  "gradle.lockfile",
  ".terraform.lock.hcl",
  "Package.resolved",
];

const MANIFESTS = ["package.json", "go.mod", "Cargo.toml", "requirements.txt", "src/lock.ts"];

const PATTERNS = [
  { rule: "lockfile", pattern: "**/*.lock", skipped: "apps/web/yarn.lock", kept: "src/lock.ts" },
  { rule: "lockfile", pattern: "**/package-lock.json", skipped: "package-lock.json", kept: "package.json" },
  { rule: "lockfile", pattern: "**/npm-shrinkwrap.json", skipped: "npm-shrinkwrap.json", kept: "shrinkwrap.json" },
  { rule: "lockfile", pattern: "**/pnpm-lock.yaml", skipped: "pnpm-lock.yaml", kept: "pnpm-workspace.yaml" },
  { rule: "lockfile", pattern: "**/bun.lockb", skipped: "bun.lockb", kept: "bunfig.toml" },
  { rule: "lockfile", pattern: "**/go.sum", skipped: "services/api/go.sum", kept: "services/api/go.mod" },
  { rule: "lockfile", pattern: "**/go.work.sum", skipped: "go.work.sum", kept: "go.work" },
  { rule: "lockfile", pattern: "**/packages.lock.json", skipped: "src/App/packages.lock.json", kept: "packages.json" },
  { rule: "lockfile", pattern: "**/gradle.lockfile", skipped: "app/gradle.lockfile", kept: "app/build.gradle" },
  { rule: "lockfile", pattern: "**/.terraform.lock.hcl", skipped: "infra/.terraform.lock.hcl", kept: "infra/main.tf" },
  { rule: "lockfile", pattern: "**/Package.resolved", skipped: "Package.resolved", kept: "Package.swift" },
  { rule: "minified", pattern: "**/*.min.{js,mjs,cjs,css}", skipped: "public/app.min.js", kept: "src/admin.js" },
  { rule: "minified", pattern: "**/*.{js,mjs,cjs,css}.map", skipped: "public/app.css.map", kept: "config/site.map" },
  {
    rule: "snapshot",
    pattern: "**/__snapshots__/**",
    skipped: "test/__snapshots__/view.txt",
    kept: "test/shots/a.txt",
  },
  { rule: "snapshot", pattern: "**/*.snap", skipped: "test/view.test.ts.snap", kept: "src/snap.ts" },
  { rule: "generated", pattern: "**/generated/**", skipped: "src/generated/client.ts", kept: "src/generated.ts" },
  { rule: "generated", pattern: "**/*.generated.*", skipped: "src/api.generated.ts", kept: "src/generator.ts" },
  { rule: "generated", pattern: "**/*.pb.go", skipped: "rpc/user.pb.go", kept: "rpc/user.go" },
  { rule: "generated", pattern: "**/*_pb2.py", skipped: "rpc/user_pb2.py", kept: "rpc/user.py" },
  { rule: "generated", pattern: "**/*_pb2_grpc.py", skipped: "rpc/user_pb2_grpc.py", kept: "rpc/user_grpc.py" },
] as const;

function skippedRules(paths: readonly string[]): Record<string, string> {
  return Object.fromEntries(filter.apply(textDiff(paths), NO_LISTS).skipped.map((file) => [file.path, file.rule]));
}

describe("lockfiles", () => {
  test.each(LOCKFILES)("%s is a lockfile in the root and in a folder", (name) => {
    const nested = `packages/app/${name}`;

    expect(skippedRules([name, nested])).toEqual({ [name]: "lockfile", [nested]: "lockfile" });
  });

  test("a manifest and a source file with lock in its name are reviewed", () => {
    const result = filter.apply(textDiff(MANIFESTS), NO_LISTS);

    expect(result.skipped).toEqual([]);
    expect(result.files.map((file) => file.path)).toEqual(MANIFESTS);
  });
});

describe("built-in rules", () => {
  test("every built-in glob has a case here, under its rule", () => {
    const listed = MechanicalFiles.RULES.flatMap(({ rule, patterns }) =>
      patterns.map((pattern) => ({ rule, pattern })),
    );

    expect(listed).toEqual(PATTERNS.map(({ rule, pattern }) => ({ rule, pattern })));
  });

  test.each(PATTERNS)("$pattern skips $skipped as $rule and keeps $kept", ({ rule, skipped, kept }) => {
    const result = filter.apply(textDiff([skipped, kept]), NO_LISTS);

    expect(result.skipped).toEqual([{ path: skipped, rule }]);
    expect(result.files).toEqual([{ status: "modified", path: kept }]);
  });

  test("a bare map file, a vector image and the usual output folders are reviewed", () => {
    const kept = [
      "config/site.map",
      "logo.svg",
      "dist/app.js",
      "build/out.txt",
      "vendor/lib/x.go",
      "db/migrations/1.sql",
    ];

    expect(skippedRules(kept)).toEqual({});
  });

  test("the globs keep upper and lower case apart", () => {
    expect(skippedRules(["package.resolved", "YARN.LOCK", "src/Generated/a.ts"])).toEqual({});
  });
});
