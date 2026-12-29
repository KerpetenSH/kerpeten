import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sh } from "../git/git-utils.ts";
import { FakeGitHub } from "./FakeGitHub.ts";
import { FakeGitLab } from "./FakeGitLab.ts";
import type { FakeEnding, FakeGitHubCall, FakeGitHubStart, FakeGitHubState } from "./types/fake-github.ts";
import type {
  FakeDiffFields,
  FakeDiffFile,
  FakeDiscussion,
  FakeGitLabCall,
  FakeGitLabStart,
  FakeGitLabState,
  FakeNote,
} from "./types/fake-gitlab.ts";
import type {
  CliAnswer,
  CliName,
  GhPaths,
  GlabPaths,
  MergeRequestFields,
  NoteFields,
  PositionFields,
  PullFields,
} from "./types/platform.ts";

export const SHA_A = "a".repeat(40);
export const SHA_B = "b".repeat(40);
export const SHA_C = "c".repeat(40);

export const GITHUB_ORIGIN = "https://github.com/Acme/Shop.git";

export const GITLAB_ORIGIN = "git@gitlab.com:acme/shop.git";

function quoted(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

export function originRepo(dir: string, origin?: string): string {
  sh(dir, ["init", "-q", "-b", "main"]);

  if (origin !== undefined) sh(dir, ["remote", "add", "origin", origin]);

  return dir;
}

export function ghPaths(number: number, repository = "Acme/Shop"): GhPaths {
  return {
    pull: `repos/${repository}/pulls/${number}`,
    comments: `repos/${repository}/pulls/${number}/comments?per_page=100`,
    reviews: `repos/${repository}/pulls/${number}/reviews?per_page=100`,
    conversation: `repos/${repository}/issues/${number}/comments?per_page=100`,
  };
}

export function glabPaths(number: number, project = "acme/shop"): GlabPaths {
  const segment = encodeURIComponent(project);

  return {
    mergeRequest: `projects/${segment}/merge_requests/${number}`,
    discussions: `projects/${segment}/merge_requests/${number}/discussions?per_page=100`,
  };
}

export function fakeCli(dir: string, name: CliName, answers: Readonly<Record<string, CliAnswer>>, before = ""): string {
  const cases = Object.entries(answers).map(([path, answer]) =>
    [
      `  ${quoted(path)})`,
      `    printf '%s' ${quoted(answer.stdout ?? "")}`,
      `    printf '%s' ${quoted(answer.stderr ?? "")} >&2`,
      ...(answer.hangs === true ? ["    exec /bin/sleep 30"] : []),
      `    exit ${answer.exitCode ?? 0} ;;`,
    ].join("\n"),
  );

  const script = [
    "#!/bin/sh",
    `(IFS='|'; printf '%s\\n' "$*") >> ${quoted(join(dir, `${name}-calls.txt`))}`,
    `printf '%s\\n' "$PWD" >> ${quoted(join(dir, `${name}-cwd.txt`))}`,
    before,
    'for last in "$@"; do :; done',
    'case "$last" in',
    ...cases,
    "  *)",
    `    printf 'the fake ${name} has no answer for: %s\\n' "$*" >&2`,
    "    exit 97 ;;",
    "esac",
    "",
  ].join("\n");

  const path = join(dir, name);

  writeFileSync(path, script);
  chmodSync(path, 0o755);

  return path;
}

export function fakeGh(dir: string, answers: Readonly<Record<string, CliAnswer>>, before = ""): string {
  return fakeCli(dir, "gh", answers, before);
}

export function fakeGitHub(dir: string, start: FakeGitHubStart = {}): string {
  const state: FakeGitHubState = {
    user: start.user ?? FakeGitHub.USER,
    pull: start.pull ?? pullJson(),
    pullReads: 0,
    nextId: 9001,
    reviews: [],
    lineComments: [...(start.lineComments ?? [])],
    conversation: [...(start.conversation ?? [])],
    reactions: {},
    rules: start.rules ?? {},
    calls: [],
  };

  const source = join(import.meta.dir, "FakeGitHub.ts");

  const program = `import { FakeGitHub } from ${JSON.stringify(source)}; process.exit(await FakeGitHub.main(${JSON.stringify(dir)}, process.argv.slice(1)));`;

  const path = join(dir, "gh");

  writeFileSync(join(dir, FakeGitHub.STATE_FILE), JSON.stringify(state));
  writeFileSync(path, ["#!/bin/sh", `exec ${quoted(process.execPath)} -e ${quoted(program)} -- "$@"`, ""].join("\n"));
  chmodSync(path, 0o755);

  return path;
}

export function gitHub(dir: string): FakeGitHubState {
  return FakeGitHub.read(dir);
}

export function pushToGitHub(dir: string, headSha: string, rules?: FakeGitHubState["rules"]): void {
  const state = gitHub(dir);
  const pull = JSON.parse(state.pull);

  const pushed: FakeGitHubState = {
    ...state,
    pull: JSON.stringify({ ...pull, head: { ...pull.head, sha: headSha } }),
    rules: rules ?? state.rules,
  };

  writeFileSync(join(dir, FakeGitHub.STATE_FILE), JSON.stringify(pushed));
}

/** Gives line comment `id` a 👎 of `login`, or with `login` undefined takes all its 👎 back. */
export function thumbsDownOnGitHub(dir: string, id: number, login?: string): void {
  const state = gitHub(dir);
  const reactions = login === undefined ? [] : [...(state.reactions[String(id)] ?? [])];

  if (login !== undefined) {
    reactions.push({ id: state.nextId++, content: "-1", created_at: FakeGitHub.NOW, user: { login } });
  }

  writeFileSync(
    join(dir, FakeGitHub.STATE_FILE),
    JSON.stringify({ ...state, reactions: { ...state.reactions, [id]: reactions } }),
  );
}

/** A reply of `login` under line comment `id`. */
export function replyOnGitHub(dir: string, id: number, body: string, login: string): void {
  const state = gitHub(dir);
  const comment = state.lineComments.find((found) => found.id === id);

  if (comment === undefined) throw new Error(`the fake gh has no line comment ${id}`);

  const reply = {
    ...comment,
    id: state.nextId++,
    user: { login },
    body,
    in_reply_to_id: id,
    created_at: FakeGitHub.NOW,
  };

  writeFileSync(
    join(dir, FakeGitHub.STATE_FILE),
    JSON.stringify({ ...state, lineComments: [...state.lineComments, reply] }),
  );
}

/** Merges or closes the pull request, with `headSha` as its last commit. */
export function endOnGitHub(dir: string, headSha: string, ending: FakeEnding, merged = true): void {
  const state = gitHub(dir);
  const pull = JSON.parse(state.pull);

  const ended = {
    ...pull,
    head: { ...pull.head, sha: headSha },
    state: "closed",
    merged,
    closed_at: "2026-12-01T12:00:00Z",
  };

  writeFileSync(join(dir, FakeGitHub.STATE_FILE), JSON.stringify({ ...state, pull: JSON.stringify(ended), ending }));
}

/** Merges the merge request, with `headSha` as its last commit; `ending.resolved` names the resolved notes. */
export function endOnGitLab(dir: string, headSha: string, ending: FakeEnding): void {
  const state = gitLab(dir);
  const mergeRequest = JSON.parse(state.mergeRequest);
  const ended = { ...mergeRequest, sha: headSha, state: "merged", merged_at: "2026-12-01T15:00:00.000+03:00" };

  const discussions = state.discussions.map((discussion) => ({
    ...discussion,
    notes: discussion.notes.map((note) =>
      note.resolvable ? { ...note, resolved: ending.resolved.includes(note.id) } : note,
    ),
  }));

  writeFileSync(
    join(dir, FakeGitLab.STATE_FILE),
    JSON.stringify({ ...state, mergeRequest: `${JSON.stringify(ended)}\n`, discussions, ending }),
  );
}

export function gitHubWrites(dir: string): FakeGitHubCall[] {
  return gitHub(dir).calls.filter((call) => call.input !== undefined);
}

export function diffFile(fields: FakeDiffFields): FakeDiffFile {
  return {
    old_path: "src/a.ts",
    new_path: "src/a.ts",
    new_file: false,
    renamed_file: false,
    deleted_file: false,
    collapsed: false,
    too_large: false,
    generated_file: null,
    ...fields,
  };
}

export function fakeGitLab(dir: string, start: FakeGitLabStart = {}): string {
  const state: FakeGitLabState = {
    mergeRequest: start.mergeRequest ?? mergeRequestJson(),
    mergeRequestReads: 0,
    nextId: 3001,
    publishes: 0,
    diffs: (start.diffs ?? [{ diff: "@@ -1 +1,2 @@\n one\n+two\n" }]).map((file) => diffFile(file)),
    drafts: [...(start.drafts ?? [])],
    discussions: [...(start.discussions ?? [])],
    awards: {},
    rules: start.rules ?? {},
    calls: [],
  };

  const source = join(import.meta.dir, "FakeGitLab.ts");

  const program = `import { FakeGitLab } from ${JSON.stringify(source)}; process.exit(await FakeGitLab.main(${JSON.stringify(dir)}, process.argv.slice(1)));`;

  const path = join(dir, "glab");

  writeFileSync(join(dir, FakeGitLab.STATE_FILE), JSON.stringify(state));
  writeFileSync(path, ["#!/bin/sh", `exec ${quoted(process.execPath)} -e ${quoted(program)} -- "$@"`, ""].join("\n"));
  chmodSync(path, 0o755);

  return path;
}

export function gitLab(dir: string): FakeGitLabState {
  return FakeGitLab.read(dir);
}

export function gitLabNotes(dir: string): FakeNote[] {
  return gitLab(dir).discussions.flatMap((discussion) => discussion.notes);
}

/** Gives note `id` an award `name` of `username`, or with `username` undefined takes all its awards back. */
export function awardOnGitLab(dir: string, id: number, username?: string, name = "thumbsdown"): void {
  const state = gitLab(dir);
  const awards = username === undefined ? [] : [...(state.awards[String(id)] ?? [])];

  if (username !== undefined) {
    awards.push({ id: state.nextId++, name, created_at: FakeGitLab.NOW, user: { id: 5, username } });
  }

  writeFileSync(
    join(dir, FakeGitLab.STATE_FILE),
    JSON.stringify({ ...state, awards: { ...state.awards, [id]: awards } }),
  );
}

/** A reply of `username` in the discussion of note `id`. */
export function replyOnGitLab(dir: string, id: number, body: string, username: string): void {
  const state = gitLab(dir);
  const discussion = state.discussions.find((found) => found.notes.some((note) => note.id === id));

  if (discussion === undefined) throw new Error(`the fake glab has no note ${id}`);

  discussion.notes.push({
    id: state.nextId++,
    type: "DiffNote",
    body,
    author: { id: 6, username },
    created_at: FakeGitLab.NOW,
    system: false,
    noteable_type: "MergeRequest",
    resolvable: true,
  });

  writeFileSync(join(dir, FakeGitLab.STATE_FILE), JSON.stringify(state));
}

export function gitLabWrites(dir: string): FakeGitLabCall[] {
  return gitLab(dir).calls.filter((call) => call.args[call.args.indexOf("--method") + 1] !== "GET");
}

export function pushToGitLab(
  dir: string,
  headSha: string,
  diffs: readonly FakeDiffFields[],
  rules?: FakeGitLabState["rules"],
): void {
  const state = gitLab(dir);
  const mergeRequest = JSON.parse(state.mergeRequest);

  const pushed: FakeGitLabState = {
    ...state,
    mergeRequest: `${JSON.stringify({
      ...mergeRequest,
      sha: headSha,
      diff_refs: { ...mergeRequest.diff_refs, head_sha: headSha },
    })}\n`,
    diffs: diffs.map((file) => diffFile(file)),
    rules: rules ?? state.rules,
  };

  writeFileSync(join(dir, FakeGitLab.STATE_FILE), JSON.stringify(pushed));
}

export function generalNote(id: number, body: string, username: string = FakeGitLab.USER): FakeDiscussion {
  return {
    id: id.toString(16).padStart(40, "0"),
    individual_note: true,
    notes: [
      {
        id,
        type: null,
        body,
        author: { id: 2, username },
        created_at: FakeGitLab.NOW,
        system: false,
        noteable_type: "MergeRequest",
        resolvable: false,
      },
    ],
  };
}

export function fakeGlab(dir: string, answers: Readonly<Record<string, CliAnswer>>, before = ""): string {
  return fakeCli(dir, "glab", answers, before);
}

export function cliCalls(dir: string, name: CliName): string[][] {
  const path = join(dir, `${name}-calls.txt`);

  if (!existsSync(path)) return [];

  return readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((line) => line.split("|"));
}

export function ghCalls(dir: string): string[][] {
  return cliCalls(dir, "gh");
}

export function glabCalls(dir: string): string[][] {
  return cliCalls(dir, "glab");
}

export function cliDirs(dir: string, name: CliName): string[] {
  return readFileSync(join(dir, `${name}-cwd.txt`), "utf8")
    .trim()
    .split("\n");
}

export function pullJson(fields: PullFields = {}): string {
  const number = fields.number ?? 12;

  return JSON.stringify({
    url: `https://api.github.com/repos/Acme/Shop/pulls/${number}`,
    html_url: fields.htmlUrl ?? `https://github.com/Acme/Shop/pull/${number}`,
    number,
    state: fields.state ?? "open",
    merged: fields.merged ?? false,
    title: fields.title ?? "Add div",
    body: fields.body === undefined ? "Adds a division helper." : fields.body,
    user: { login: "octocat" },
    head: { sha: fields.headSha ?? SHA_A, ref: "feature", repo: { id: 99 } },
    base: {
      sha: fields.baseSha ?? SHA_B,
      ref: "main",
      repo: { id: fields.repoId ?? 4242, full_name: fields.fullName ?? "Acme/Shop" },
    },
  });
}

export function slurped(...pages: readonly (readonly unknown[])[]): string {
  return JSON.stringify(pages);
}

export function noComments(number: number, repository?: string): Record<string, CliAnswer> {
  const paths = ghPaths(number, repository);

  return {
    [paths.comments]: { stdout: slurped([]) },
    [paths.reviews]: { stdout: slurped([]) },
    [paths.conversation]: { stdout: slurped([]) },
  };
}

export function mergeRequestJson(fields: MergeRequestFields = {}): string {
  const iid = fields.iid ?? 12;
  const sha = fields.sha === undefined ? SHA_A : fields.sha;
  const baseSha = fields.baseSha === undefined ? SHA_B : fields.baseSha;

  const answer = {
    id: 576428090,
    iid,
    project_id: 4242,
    target_project_id: fields.projectId ?? 4242,
    source_project_id: 99,
    web_url: fields.webUrl ?? `https://gitlab.com/acme/shop/-/merge_requests/${iid}`,
    state: fields.state ?? "opened",
    title: fields.title ?? "Add div",
    description: fields.description === undefined ? "Adds a division helper." : fields.description,
    author: { username: "tanuki" },
    source_branch: "feature",
    target_branch: "main",
    sha,
    diff_refs: baseSha === null ? null : { base_sha: SHA_C, head_sha: sha, start_sha: baseSha },
  };

  return `${JSON.stringify(answer)}\n`;
}

export function jsonLines(...entries: readonly unknown[]): string {
  return entries.map((entry) => `${JSON.stringify(entry)}\n`).join("");
}

export function noDiscussions(number: number, project?: string): Record<string, CliAnswer> {
  return { [glabPaths(number, project).discussions]: { stdout: jsonLines() } };
}

export function position(fields: PositionFields = {}) {
  return {
    base_sha: SHA_B,
    start_sha: SHA_C,
    head_sha: SHA_A,
    old_path: "src/a.ts",
    new_path: "src/a.ts",
    position_type: "text",
    old_line: null,
    new_line: 7,
    line_range: null,
    ...fields,
  };
}

export function note(id: number, fields: NoteFields = {}) {
  return {
    id,
    type: null,
    body: "y can be 0",
    author: { id: 1, username: "ada", name: "Ada" },
    created_at: "2026-11-20T10:00:00.000Z",
    updated_at: "2026-11-20T10:00:00.000Z",
    system: false,
    noteable_type: "MergeRequest",
    resolvable: false,
    ...fields,
  };
}

export function discussion(id: string, ...notes: readonly unknown[]) {
  return { id, individual_note: notes.length === 1, notes };
}
