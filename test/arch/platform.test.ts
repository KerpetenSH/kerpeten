import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CapabilityUses, capabilitySpec, harnessSpec } from "@kerpetensh/harness-kit";
import { GitHubClosing } from "../../src/capability/platform/GitHubClosing.ts";
import { GitHubCommentWriter } from "../../src/capability/platform/GitHubCommentWriter.ts";
import { GitHubPlatform } from "../../src/capability/platform/GitHubPlatform.ts";
import { GitLabClosing } from "../../src/capability/platform/GitLabClosing.ts";
import { GitLabCommentWriter } from "../../src/capability/platform/GitLabCommentWriter.ts";
import { GitLabPlatform } from "../../src/capability/platform/GitLabPlatform.ts";
import { OriginProject } from "../../src/capability/platform/OriginProject.ts";
import { PlatformChoice } from "../../src/capability/platform/PlatformChoice.ts";
import { RepoJail } from "../../src/capability/repo/RepoJail.ts";
import { Harnesses } from "../../src/harnesses/Harnesses.ts";
import { ReplayWriteStep } from "../../src/workflow/replay/step/ReplayWriteStep.ts";
import { CommentPublisher } from "../../src/workflow/review/CommentPublisher.ts";
import { CommentWriteStep } from "../../src/workflow/review/step/CommentWriteStep.ts";
import { MergeRequestStep } from "../../src/workflow/review/step/MergeRequestStep.ts";
import { ReviewScopeStep } from "../../src/workflow/review/step/ReviewScopeStep.ts";
import { WrittenCommentStep } from "../../src/workflow/review/step/WrittenCommentStep.ts";

const root = join(import.meta.dir, "..", "..");
const PLATFORM = "src/capability/platform/";

const IMPORT =
  /\b(?:import|export)\b[^;]*from\s*["'][^"']*capability\/platform\/[^"']*["']|\bimport\s*\(\s*["'][^"']*capability\/platform\//;

const READERS = [
  "src/app/RunKeys.ts",
  "src/workflow/review/",
  "src/workflow/review-command/",
  "src/workflow/collect/",
  "src/workflow/replay/",
];

const PLATFORMS = [
  {
    capability: GitHubPlatform,
    file: "GitHubPlatform.ts",
    reads: ["account", "comments", "mergeRequest", "thumbsDowns"],
  },
  {
    capability: GitLabPlatform,
    file: "GitLabPlatform.ts",
    reads: ["account", "comments", "mergeRequest", "thumbsDowns"],
  },
];

const CLOSINGS = [
  { capability: GitHubClosing, file: "GitHubClosing.ts" },
  { capability: GitLabClosing, file: "GitLabClosing.ts" },
];

const WRITER = { capability: GitHubCommentWriter, file: "GitHubCommentWriter.ts" };

const GITLAB_WRITER = { capability: GitLabCommentWriter, file: "GitLabCommentWriter.ts" };

const WRITERS = [WRITER, GITLAB_WRITER];

const GITHUB_CLI = "GitHubCli.ts";

const GITLAB_CLI = "GitLabCli.ts";

const CONCRETE =
  /\bfrom\s*["'][^"']*capability\/platform\/Git(?:Hub|Lab)(?:Platform|Closing|CommentWriter|Cli)\.ts["']/;

const WRITES = /\b(?:POST|PATCH|PUT|DELETE)\b|--input|--field|--raw-field|"-[fFX]"/;

function platformSource(file: string): string {
  return readFileSync(join(root, PLATFORM, file), "utf8");
}

function published(capability: { readonly prototype: object }, file: string): string[] {
  const own = Object.getOwnPropertyNames(capability.prototype).filter((name) => name !== "constructor");
  const source = platformSource(file);

  return own.filter((name) => new RegExp(`^  public (?:async )?${name}\\(`, "m").test(source)).sort();
}

test("only the review workflows and the composition root import the platform capability, its types included", () => {
  const importing = [...new Bun.Glob("src/**/*.ts").scanSync({ cwd: root })]
    .filter((path) => !path.startsWith(PLATFORM))
    .filter((path) => IMPORT.test(readFileSync(join(root, path), "utf8")))
    .sort();

  expect(importing).toContain("src/app/RunKeys.ts");
  expect(importing).toContain("src/workflow/review/step/MergeRequestStep.ts");
  expect(importing).toContain("src/workflow/review/step/WrittenCommentStep.ts");
  expect(importing).toContain("src/workflow/review/CommentPublisher.ts");
  expect(importing).toContain("src/workflow/review/step/ReviewScopeStep.ts");
  expect(importing.filter((path) => !READERS.some((reader) => path.startsWith(reader)))).toEqual([]);
});

test("no workflow names a platform capability: the flow steps take the platform from the run's platform choice", () => {
  const naming = [...new Bun.Glob("src/workflow/**/*.ts").scanSync({ cwd: root })]
    .filter((path) => CONCRETE.test(readFileSync(join(root, path), "utf8")))
    .sort();

  expect(naming).toEqual([]);

  expect(CapabilityUses.of(PlatformChoice).map((use) => use.capability)).toEqual(
    expect.arrayContaining([...PLATFORMS, ...WRITERS].map((platform) => platform.capability)),
  );

  expect(CapabilityUses.of(MergeRequestStep).map((use) => use.capability)).toEqual([PlatformChoice]);
  expect(CapabilityUses.of(WrittenCommentStep).map((use) => use.capability)).toEqual([PlatformChoice]);
  expect(CapabilityUses.of(CommentPublisher).map((use) => use.capability)).toEqual([PlatformChoice]);
  expect(CapabilityUses.of(CommentWriteStep).map((use) => use.capability)).toEqual([CommentPublisher]);
  expect(CapabilityUses.of(ReplayWriteStep).map((use) => use.capability)).toEqual([OriginProject, CommentPublisher]);
  expect(CapabilityUses.of(ReviewScopeStep).map((use) => use.capability)).toContain(PlatformChoice);

  for (const { capability } of PLATFORMS) {
    expect(CapabilityUses.of(ReviewScopeStep).map((use) => use.capability)).not.toContain(capability);
  }
});

function reachedByTools(): Set<object> {
  const reached = new Set<object>();
  const open: object[] = Harnesses.ALL.flatMap((harness) => [...harnessSpec(harness).tools]);

  for (let target = open.pop(); target !== undefined; target = open.pop()) {
    for (const use of CapabilityUses.of(target)) {
      if (reached.has(use.capability)) continue;

      reached.add(use.capability);
      open.push(use.capability);
    }
  }

  return reached;
}

test("the platform capabilities, the writers among them, declare no permission, so no tool can take them, and no tool of a harness reaches them or the platform choice", () => {
  const reached = reachedByTools();

  expect(reached).toContain(RepoJail);
  expect(reached).not.toContain(PlatformChoice);
  expect(reached).not.toContain(OriginProject);

  for (const { capability } of [...PLATFORMS, ...CLOSINGS, ...WRITERS]) {
    expect(capabilitySpec(capability).permission).toBeUndefined();
    expect(reached).not.toContain(capability);
  }
});

for (const { capability, file, reads } of PLATFORMS) {
  test(`every public method of ${capability.name} is one of its typed reads, and nothing in it writes`, () => {
    const source = platformSource(file);

    expect(published(capability, file)).toEqual(reads);
    expect(source).not.toMatch(/^ {2}public (?:async )?\w+\([^)]*(?:args|string\[\])/m);
    expect(source).not.toMatch(WRITES);
  });
}

test("the GitHub reader starts gh only through the shared GET: neither it nor what it shares with the writer can write", () => {
  const reader = platformSource("GitHubPlatform.ts");
  const shared = platformSource(GITHUB_CLI);

  expect(reader).toContain("export class GitHubPlatform extends GitHubCli ");
  expect(reader).not.toMatch(/this\.(?:stream|collect)\(|--method/);

  expect(shared).not.toMatch(WRITES);
  expect([...shared.matchAll(/"--method", "(\w+)"/g)].map((match) => match[1])).toEqual(["GET"]);
  expect(shared.match(/this\.(?:stream|collect)\(/g)).toEqual(["this.stream("]);
  expect(shared).toContain('const read = [...GitHubCli.READ, "--hostname", project.host, ...args];');
  expect(published({ prototype: Object.getPrototypeOf(GitHubPlatform.prototype) }, GITHUB_CLI)).toEqual([]);
});

test("the GitLab reader starts glab only through the shared GET: neither it nor the base it extends can write", () => {
  const reader = platformSource("GitLabPlatform.ts");
  const shared = platformSource(GITLAB_CLI);

  expect(reader).toContain("export class GitLabPlatform extends GitLabCli ");
  expect(reader).not.toMatch(/this\.(?:stream|collect)\(|--method/);

  expect(shared).not.toMatch(WRITES);
  expect([...shared.matchAll(/"--method", "(\w+)"/g)].map((match) => match[1])).toEqual(["GET"]);
  expect(shared.match(/this\.(?:stream|collect)\(/g)).toEqual(["this.stream("]);
  expect(shared).toContain('const read = [...GitLabCli.READ, "--hostname", project.host, ...args];');
  expect(published({ prototype: Object.getPrototypeOf(GitLabPlatform.prototype) }, GITLAB_CLI)).toEqual([]);
});

test("the readers of a merge request that ended have three typed reads; the one request of GitHub that is no GET is a fixed GraphQL query, never a mutation", () => {
  for (const { capability, file } of CLOSINGS) {
    const source = platformSource(file);

    expect(published(capability, file)).toEqual(["file", "project", "resolved"]);
    expect(source).not.toMatch(/^ {2}public (?:async )?\w+\([^)]*(?:args|string\[\])/m);
    expect(source).not.toMatch(/\b(?:POST|PATCH|PUT|DELETE)\b|--input|--method|"-[fFX]"|mutation/);
  }

  const github = platformSource("GitHubClosing.ts");

  expect(github.match(/this\.(?:stream|collect)\(/g)).toEqual(["this.stream("]);
  expect(github.match(/graphql/g)).toEqual(["graphql"]);

  expect([...github.matchAll(/`query=\$\{([\w.]+)\}`/g)].map((match) => match[1])).toEqual(["GitHubClosing.THREADS"]);
  expect(github).toMatch(/private static readonly THREADS =\s+"query\(/);
  expect(platformSource("GitLabClosing.ts")).not.toMatch(/this\.(?:stream|collect)\(/);
});

test("the GitHub writer has three typed methods and makes three fixed requests, with the text on standard input", () => {
  const source = platformSource(WRITER.file);

  expect(published(WRITER.capability, WRITER.file)).toEqual(["blocked", "writeGeneralComment", "writeLineComments"]);
  expect(source).not.toMatch(/^ {2}public (?:async )?\w+\([^)]*(?:args|string\[\])/m);

  expect([...source.matchAll(/"--method", "(\w+)"/g)].map((match) => match[1]).sort()).toEqual(["PATCH", "POST"]);
  expect(source).not.toMatch(/\b(?:PUT|DELETE)\b|--field|--raw-field|"-[fFX]"/);

  expect(source.match(/this\.(?:stream|collect)\(/g)).toEqual(["this.stream("]);

  expect(source).toContain(
    'const write = [...method, "--hostname", project.host, path, ...GitHubCommentWriter.FROM_STDIN];',
  );

  expect(source).toContain('private static readonly FROM_STDIN: readonly string[] = ["--input", "-"];');
  expect(source).toMatch(/const path = `repos\/\$\{project\.path\}\/\$\{endpoint\}`;/);

  const sent = [...source.matchAll(/this\.send\(\s*project,\s*number,\s*GitHubCommentWriter\.(\w+),\s*(`[^`]*`)/g)];

  expect(source.match(/this\.send\(/g)?.length).toBe(sent.length);

  const shown = sent.map((match) => `${match[1]} ${match[2]?.replace(/\$\{([\w.]+)\}/g, "<$1>")}`);

  expect(shown.sort()).toEqual([
    "CREATE `issues/<number>/comments`",
    "CREATE `pulls/<number>/reviews`",
    "UPDATE `issues/comments/<ref.id>`",
  ]);
});

test("the GitLab writer has three typed methods and makes five fixed requests, with the text on standard input and no input for a request without a body", () => {
  const source = platformSource(GITLAB_WRITER.file);

  expect(published(GITLAB_WRITER.capability, GITLAB_WRITER.file)).toEqual([
    "blocked",
    "writeGeneralComment",
    "writeLineComments",
  ]);

  expect(source).toContain("export class GitLabCommentWriter extends GitLabCli ");
  expect(source).not.toMatch(/^ {2}public (?:async )?\w+\([^)]*(?:args|string\[\])/m);

  expect([...source.matchAll(/"--method", "(\w+)"/g)].map((match) => match[1]).sort()).toEqual([
    "DELETE",
    "POST",
    "PUT",
  ]);

  expect(source).not.toMatch(/\bPATCH\b|--field|--raw-field|"-[fFX]"/);

  expect(source.match(/this\.(?:stream|collect)\(/g)).toEqual(["this.stream("]);

  expect(source).toContain(
    'const write = [...method, ...GitLabCommentWriter.AS_LINES, "--hostname", project.host, path, ...from];',
  );

  expect(source).toContain("const from = body === undefined ? [] : GitLabCommentWriter.FROM_STDIN;");
  expect(source).toContain('private static readonly FROM_STDIN: readonly string[] = ["--input", "-"];');
  expect(source).toContain('private static readonly AS_LINES: readonly string[] = ["--output", "ndjson"];');

  expect(source).toMatch(
    /const path = `projects\/\$\{project\.segment\}\/merge_requests\/\$\{number\}\/\$\{endpoint\}`;/,
  );

  const sent = [...source.matchAll(/this\.send\(\s*target,\s*GitLabCommentWriter\.(\w+),\s*(`[^`]*`|"[^"]*")/g)];

  expect(source.match(/this\.send\(/g)?.length).toBe(sent.length);

  const shown = sent.map((match) => `${match[1]} ${match[2]?.slice(1, -1).replace(/\$\{([\w.]+)\}/g, "<$1>")}`);

  expect(shown.sort()).toEqual([
    "CREATE draft_notes",
    "CREATE draft_notes/bulk_publish",
    "CREATE notes",
    "REMOVE draft_notes/<draft>",
    "UPDATE notes/<ref.id>",
  ]);
});

test("the platform capabilities, the writers and the platform choice take the project from the origin remote, and only the origin project reads the URL of a remote", () => {
  for (const user of [...[...PLATFORMS, ...WRITERS].map((platform) => platform.capability), PlatformChoice]) {
    expect(CapabilityUses.of(user).map((use) => use.capability)).toContain(OriginProject);
  }

  const reading = [...new Bun.Glob("src/**/*.ts").scanSync({ cwd: root })]
    .filter((path) => /originUrl\(|RemoteProject\.parse\(/.test(readFileSync(join(root, path), "utf8")))
    .sort();

  expect(reading).toEqual(["src/capability/git/Git.ts", "src/capability/platform/OriginProject.ts"]);

  for (const file of [GITHUB_CLI, GITLAB_CLI, ...WRITERS.map((writer) => writer.file)]) {
    const source = platformSource(file);

    expect(source).not.toMatch(/\{owner\}\/\{repo\}|:fullpath/);
    expect(source).toContain('"--hostname", project.host');
  }
});
