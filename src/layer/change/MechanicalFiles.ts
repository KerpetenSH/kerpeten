import type { MechanicalRule } from "./types/change.ts";

/**
 * The built-in rules for mechanical files: files a tool writes and nobody reads line by line, so their diff is left
 * out of a review. The rules are in the order they are tried, and the first glob that matches a path names its rule.
 * A glob is matched against the path from the repository root, with upper and lower case kept apart; its two leading
 * stars stand for any number of folders, none included, so it also matches a file in the root.
 *
 * The list holds only names that say for certain what the file is. Folders such as `dist/`, `build/`, `vendor/` and
 * `node_modules/` and database migrations are not in it: a project names those in its own `ignore` list. A source
 * map is matched only beside a script or a style sheet, because a bare `.map` file may be anything.
 */
export class MechanicalFiles {
  public static readonly RULES: readonly MechanicalRule[] = [
    {
      rule: "lockfile",
      patterns: [
        "**/*.lock",
        "**/package-lock.json",
        "**/npm-shrinkwrap.json",
        "**/pnpm-lock.yaml",
        "**/bun.lockb",
        "**/go.sum",
        "**/go.work.sum",
        "**/packages.lock.json",
        "**/gradle.lockfile",
        "**/.terraform.lock.hcl",
        "**/Package.resolved",
      ],
    },
    { rule: "minified", patterns: ["**/*.min.{js,mjs,cjs,css}", "**/*.{js,mjs,cjs,css}.map"] },
    { rule: "snapshot", patterns: ["**/__snapshots__/**", "**/*.snap"] },
    {
      rule: "generated",
      patterns: ["**/generated/**", "**/*.generated.*", "**/*.pb.go", "**/*_pb2.py", "**/*_pb2_grpc.py"],
    },
  ];
}
