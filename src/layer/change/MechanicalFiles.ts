import type { MechanicalRule } from "./types/change.ts";

/**
 * The built-in rules for files a tool writes, whose diff a review leaves out; the first glob that matches a path names
 * its rule.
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
