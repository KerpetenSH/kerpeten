import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KerpetenApp } from "../../../src/app/KerpetenApp.ts";
import { GitLabCommentWriter } from "../../../src/capability/platform/GitLabCommentWriter.ts";
import { PlatformError } from "../../../src/capability/platform/PlatformError.ts";
import { PlatformLimits } from "../../../src/capability/platform/PlatformLimits.ts";
import type { PlatformLineComment, PlatformReadLimits } from "../../../src/capability/platform/types/platform.ts";
import { runComponent } from "../../app/app-utils.ts";
import { FakeGitLab } from "./FakeGitLab.ts";
import {
  fakeGitLab,
  GITLAB_ORIGIN,
  generalNote,
  gitLab,
  gitLabNotes,
  gitLabWrites,
  mergeRequestJson,
  originRepo,
  SHA_A,
  SHA_B,
  SHA_C,
} from "./platform-utils.ts";
import { TestGitLabCommentWriter } from "./TestGitLabCommentWriter.ts";
import type { FakeDiffFields, FakeDraft, FakeGitLabStart } from "./types/fake-gitlab.ts";

const COMPONENTS = [
  ...KerpetenApp.COMPONENTS.filter((component) => component !== GitLabCommentWriter),
  TestGitLabCommentWriter,
];

const LIMITS: PlatformReadLimits = { bytes: PlatformLimits.READ_BYTES, ms: PlatformLimits.READ_MS };

const READ = ["api", "--method", "GET", "--output", "ndjson", "--hostname", "gitlab.com"];

const READ_ALL = [...READ, "--paginate"];

const POST = ["api", "--method", "POST", "--output", "ndjson", "--hostname", "gitlab.com"];

const PUT = ["api", "--method", "PUT", "--output", "ndjson", "--hostname", "gitlab.com"];

const DELETE = ["api", "--method", "DELETE", "--output", "ndjson", "--hostname", "gitlab.com"];

const FROM_STDIN = ["--input", "-"];

const MR = "projects/acme%2Fshop/merge_requests/12";

const BEFORE_DRAFTS = [
  [...READ, MR],
  [...READ, "user"],
  [...READ_ALL, `${MR}/draft_notes?per_page=100`],
  [...READ_ALL, `${MR}/diffs?per_page=100`],
];

const DRAFT = [...POST, `${MR}/draft_notes`, ...FROM_STDIN];

const PUBLISH = [...POST, `${MR}/draft_notes/bulk_publish`];

const READ_BACK = [...READ_ALL, `${MR}/discussions?per_page=100`];

const AGAIN = "run again: what is already written is not written a second time";

const ACCOUNT = "the account glab is signed in to gitlab.com with";

const REFS = { base_sha: SHA_C, start_sha: SHA_B, head_sha: SHA_A, position_type: "text" };

const FILES: readonly FakeDiffFields[] = [
  { diff: "@@ -1,4 +1,6 @@\n one\n+two\n+three\n four\n five\n six\n" },
  {
    old_path: "src/old.ts",
    new_path: "src/new.ts",
    renamed_file: true,
    diff: "@@ -1,2 +1,3 @@\n keep\n+added\n keep\n",
  },
  { old_path: "big.json", new_path: "big.json", collapsed: true, diff: "" },
  { old_path: "huge.json", new_path: "huge.json", too_large: true, diff: "" },
  { old_path: "moved.ts", new_path: "moved-here.ts", renamed_file: true, diff: "" },
];

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A new repository whose remote `origin` is at `origin`, the test project on gitlab.com when none is given. */
function tempDir(origin: string = GITLAB_ORIGIN): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "kerpeten-gitlab-writer-")));

  dirs.push(dir);

  return originRepo(dir, origin);
}

/**
 * The writer of a new run in `dir`, with a fake GitLab there that starts as `start` says, with the files `FILES` in
 * its diff when it names none, and with the call budget `limits`.
 */
function writer(
  dir: string,
  start: FakeGitLabStart = {},
  limits: PlatformReadLimits = LIMITS,
): Promise<TestGitLabCommentWriter> {
  return runComponent(
    TestGitLabCommentWriter,
    { repo: dir, glabCommand: fakeGitLab(dir, { diffs: FILES, ...start }), glabLimits: limits },
    { components: COMPONENTS },
  );
}

/** A line comment on `line` of `file`, from `startLine` when one is given, whose text ends with a marker of its own. */
function onLine(line: number, startLine = line, file = "src/a.ts"): PlatformLineComment {
  const marker = `<!-- marker of ${file} ${startLine}-${line} -->`;

  return { file, startLine, endLine: line, body: `Finding on line ${line}.\n${marker}`, marker };
}

/** Whether a text is one of the comments of these tests: it ends with a marker. */
function own(text: string): boolean {
  return /<!-- marker of [^>]* -->\s*$/.test(text);
}

/** A draft the account has on the merge request and did not publish, with the text `note`. */
function pendingDraft(id: number, note: string): FakeDraft {
  return { id, author_id: 1, merge_request_id: 576428090, note, line_code: null, position: null };
}

/** The arguments of every call the fake glab in `dir` got, in order. */
function calls(dir: string): (readonly string[])[] {
  return gitLab(dir).calls.map((call) => call.args);
}

/** The method and the end of the path of every call of the fake glab in `dir` that wrote, in order. */
function writes(dir: string): string[] {
  return gitLabWrites(dir).map((call) => {
    const path = call.args.find((arg) => arg.startsWith(MR)) ?? "";

    return `${call.args[call.args.indexOf("--method") + 1]} ${path.slice(MR.length + 1)}`;
  });
}

/** The place each draft the fake glab in `dir` was sent names, without the three commits and the type. */
function sentPlaces(dir: string): unknown[] {
  return gitLabWrites(dir)
    .filter((call) => call.args.at(-3)?.endsWith("/draft_notes") === true)
    .map((call) => {
      const { base_sha, start_sha, head_sha, position_type, ...place } = JSON.parse(call.input ?? "").position;

      expect({ base_sha, start_sha, head_sha, position_type }).toEqual(REFS);

      return place;
    });
}

describe("GitLab comment writer: the line comments", () => {
  test("makes a draft note for each comment, with the JSON on standard input, publishes them with one request and reads their note ids back", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir);
    const first = onLine(2);
    const second = onLine(3);

    expect(await gitlab.writeLineComments(12, SHA_A, [first, second], own)).toEqual({
      outcomes: [
        { kind: "written", ref: "gitlab:note/3003" },
        { kind: "written", ref: "gitlab:note/3004" },
      ],
      problems: [],
    });

    expect(calls(dir)).toEqual([...BEFORE_DRAFTS, DRAFT, DRAFT, PUBLISH, READ_BACK]);

    expect(gitLab(dir).calls.map((call) => (call.input === undefined ? undefined : JSON.parse(call.input)))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      { note: first.body, position: { ...REFS, old_path: "src/a.ts", new_path: "src/a.ts", new_line: 2 } },
      { note: second.body, position: { ...REFS, old_path: "src/a.ts", new_path: "src/a.ts", new_line: 3 } },
      undefined,
      undefined,
    ]);

    expect(gitLab(dir).drafts).toEqual([]);

    expect(gitLabNotes(dir).map((note) => [note.id, note.type, note.body])).toEqual([
      [3003, "DiffNote", first.body],
      [3004, "DiffNote", second.body],
    ]);
  });

  test("the text of a comment is never an argument of glab", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir);
    const marker = "<!-- marker of m -->";
    const body = `--method DELETE "$(touch pwned)" \`x\` :fullpath\n${marker}`;

    await gitlab.writeLineComments(12, SHA_A, [{ file: "src/a.ts", startLine: 2, endLine: 2, body, marker }], own);

    expect(calls(dir).flat().join(" ")).not.toContain("pwned");
    expect(calls(dir).flat()).not.toContain("DELETE");
    expect(gitLabNotes(dir)[0]?.body).toBe(body);
  });

  test("no comment is no call", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir);

    expect(await gitlab.writeLineComments(12, SHA_A, [], own)).toEqual({ outcomes: [], problems: [] });
    expect(calls(dir)).toEqual([]);
  });

  test("an added line is placed by its new number, an unchanged line with its old number too, a renamed file by both paths", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir);
    const comments = [onLine(2), onLine(5), onLine(2, 2, "src/new.ts"), onLine(3, 3, "src/new.ts")];
    const write = await gitlab.writeLineComments(12, SHA_A, comments, own);

    expect(write.outcomes.map((outcome) => outcome.kind)).toEqual(["written", "written", "written", "written"]);

    expect(sentPlaces(dir)).toEqual([
      { old_path: "src/a.ts", new_path: "src/a.ts", new_line: 2 },
      { old_path: "src/a.ts", new_path: "src/a.ts", old_line: 3, new_line: 5 },
      { old_path: "src/old.ts", new_path: "src/new.ts", new_line: 2 },
      { old_path: "src/old.ts", new_path: "src/new.ts", old_line: 2, new_line: 3 },
    ]);
  });

  test("a comment on more than one line sits on its last line and names its range: an added end by its new number, an unchanged end by both", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir);
    const write = await gitlab.writeLineComments(12, SHA_A, [onLine(3, 2), onLine(4, 1), onLine(3, 1)], own);

    expect(write.outcomes.map((outcome) => outcome.kind)).toEqual(["written", "written", "written"]);

    expect(sentPlaces(dir)).toEqual([
      {
        old_path: "src/a.ts",
        new_path: "src/a.ts",
        new_line: 3,
        line_range: { start: { type: "new", new_line: 2 }, end: { type: "new", new_line: 3 } },
      },
      {
        old_path: "src/a.ts",
        new_path: "src/a.ts",
        old_line: 2,
        new_line: 4,
        line_range: { start: { old_line: 1, new_line: 1 }, end: { old_line: 2, new_line: 4 } },
      },
      {
        old_path: "src/a.ts",
        new_path: "src/a.ts",
        new_line: 3,
        line_range: { start: { old_line: 1, new_line: 1 }, end: { type: "new", new_line: 3 } },
      },
    ]);
  });

  test("a merge request GitLab has made no diff for yet gets nothing: every comment is not written, and no draft is made", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { mergeRequest: mergeRequestJson({ baseSha: null }) });

    const message =
      "not written: GitLab names no commits for the diff of merge request 12 yet, which is so for a moment after a merge request is made: run again";

    expect(await gitlab.writeLineComments(12, SHA_A, [onLine(2), onLine(3)], own)).toEqual({
      outcomes: [
        { kind: "failed", message },
        { kind: "failed", message },
      ],
      problems: [],
    });

    expect(calls(dir)).toEqual([[...READ, MR]]);
  });

  test("a merge request that is no longer at the reviewed commit gets nothing", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { mergeRequest: mergeRequestJson({ sha: SHA_B }) });

    expect((await gitlab.writeLineComments(12, SHA_A, [onLine(2)], own)).outcomes).toEqual([
      {
        kind: "failed",
        message: `not written: merge request 12 is at commit ${SHA_B} now, and the review is of commit ${SHA_A}: run again to review the new commit`,
      },
    ]);

    expect(calls(dir)).toEqual([[...READ, MR]]);
  });

  test("a diff that could not be read to its end gets nothing: the places of the comments are not known", async () => {
    const dir = tempDir();
    const cut = { stdout: '{"old_path":"src/a.ts","new_path":"src/a.ts","diff":"@@ -1 +1,2 @@\\n one\\n+tw' };
    const gitlab = await writer(dir, { rules: { diffs: cut } });

    expect((await gitlab.writeLineComments(12, SHA_A, [onLine(2)], own)).outcomes).toEqual([
      {
        kind: "failed",
        message: `not written: the diff of merge request 12 could not all be read from GitLab, so the places of the comments are not known: ${MR}/diffs: the answer of glab is not the lines of entries it should be`,
      },
    ]);

    expect(calls(dir)).toEqual(BEFORE_DRAFTS);
  });

  test("a comment GitLab's diff has no line for is refused without a request, and the others are published", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir);

    const comments = [
      onLine(1, 1, "big.json"),
      onLine(1, 1, "huge.json"),
      onLine(1, 1, "moved-here.ts"),
      onLine(1, 1, "src/elsewhere.ts"),
      onLine(9),
      onLine(9, 2),
      onLine(2),
    ];

    const hidden = "GitLab shows the diff of the file collapsed or as too large, so it gives no lines to comment on";

    expect(await gitlab.writeLineComments(12, SHA_A, comments, own)).toEqual({
      outcomes: [
        { kind: "refused", reason: hidden },
        { kind: "refused", reason: hidden },
        { kind: "refused", reason: "GitLab shows no line of the file in the diff of the merge request" },
        { kind: "refused", reason: "GitLab does not show the file in the diff of the merge request" },
        { kind: "refused", reason: "line 9 is in no hunk of the diff GitLab shows for the file" },
        { kind: "refused", reason: "line 9 is in no hunk of the diff GitLab shows for the file" },
        { kind: "written", ref: "gitlab:note/3002" },
      ],
      problems: [],
    });

    expect(writes(dir)).toEqual(["POST draft_notes", "POST draft_notes/bulk_publish"]);
  });

  test("when no comment has a place, nothing is sent and nothing is published", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir);
    const write = await gitlab.writeLineComments(12, SHA_A, [onLine(1, 1, "big.json"), onLine(9)], own);

    expect(write.outcomes.map((outcome) => outcome.kind)).toEqual(["refused", "refused"]);
    expect(calls(dir)).toEqual(BEFORE_DRAFTS);
  });

  test("a draft GitLab answers without a place is deleted and its comment refused, while the others are published", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { rules: { unplacedLines: [3] } });

    expect(await gitlab.writeLineComments(12, SHA_A, [onLine(2), onLine(3), onLine(5)], own)).toEqual({
      outcomes: [
        { kind: "written", ref: "gitlab:note/3004" },
        { kind: "refused", reason: "GitLab did not find these lines in the diff of the merge request" },
        { kind: "written", ref: "gitlab:note/3005" },
      ],
      problems: [],
    });

    expect(writes(dir)).toEqual([
      "POST draft_notes",
      "POST draft_notes",
      "DELETE draft_notes/3002",
      "POST draft_notes",
      "POST draft_notes/bulk_publish",
    ]);

    expect(gitLabWrites(dir)[2]?.args).toEqual([...DELETE, `${MR}/draft_notes/3002`]);
    expect(gitLab(dir).drafts).toEqual([]);
    expect(gitLabNotes(dir).map((note) => note.id)).toEqual([3004, 3005]);
  });

  test("a draft GitLab refuses ends the write: the drafts made so far are deleted, nothing is published, and every comment that had a place is not written", async () => {
    const dir = tempDir();
    const refused = FakeGitLab.refusal(400, 'Bad request - Note {:note=>["is too long"]}');
    const gitlab = await writer(dir, { rules: { failedLines: { 3: refused } } });
    const comments = [onLine(2), onLine(9), onLine(3), onLine(5)];

    const message =
      'not written: GitLab refused the request (HTTP 400): 400 Bad request - Note {:note=>["is too long"]}';

    expect(await gitlab.writeLineComments(12, SHA_A, comments, own)).toEqual({
      outcomes: [
        { kind: "failed", message },
        { kind: "refused", reason: "line 9 is in no hunk of the diff GitLab shows for the file" },
        { kind: "failed", message },
        { kind: "failed", message },
      ],
      problems: [],
    });

    expect(writes(dir)).toEqual(["POST draft_notes", "POST draft_notes", "DELETE draft_notes/3001"]);
    expect(gitLab(dir).drafts).toEqual([]);
    expect(gitLabNotes(dir)).toEqual([]);
  });

  test("a draft GitLab fails at ends the write too: nothing is published, so nothing is on the merge request, and the message says what is not known", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { rules: { failedLines: { 3: FakeGitLab.BARE_500 } } });

    const message =
      "not written: no draft comment was published, so no line comment of this run is on the merge request; it is not known whether GitLab made the draft of one of them (glab api failed (exit 1): glab: 500); run again: a draft that is left is deleted first";

    expect(await gitlab.writeLineComments(12, SHA_A, [onLine(2), onLine(3)], own)).toEqual({
      outcomes: [
        { kind: "failed", message },
        { kind: "failed", message },
      ],
      problems: [],
    });

    expect(writes(dir)).toEqual(["POST draft_notes", "POST draft_notes", "DELETE draft_notes/3001"]);
    expect(gitLabNotes(dir)).toEqual([]);
  });

  test("a draft that cannot be deleted after such an end stays unpublished, and one line says so", async () => {
    const dir = tempDir();

    const gitlab = await writer(dir, {
      rules: { failedLines: { 3: FakeGitLab.refusal(429, "Too Many Requests") }, remove: FakeGitLab.BARE_500 },
    });

    const write = await gitlab.writeLineComments(12, SHA_A, [onLine(2), onLine(3)], own);

    expect(write.outcomes[0]).toEqual({
      kind: "failed",
      message: `not written: GitLab takes no more requests from ${ACCOUNT} for now (HTTP 429): wait a minute and run again; what is already written is not written a second time`,
    });

    expect(write.problems).toEqual([
      "1 draft comment of this run stays on merge request 12, unpublished, because the delete failed; the next run deletes what is left: glab api failed (exit 1): glab: 500",
    ]);

    expect(gitLab(dir).drafts.map((draft) => draft.id)).toEqual([3001]);
    expect(gitLabNotes(dir)).toEqual([]);
  });

  test("a draft an earlier run of the review left is deleted before the new drafts are made", async () => {
    const dir = tempDir();
    const left = [pendingDraft(71, onLine(4).body), pendingDraft(72, `Another.\n${onLine(5).marker}\n`)];
    const gitlab = await writer(dir, { drafts: left });

    expect((await gitlab.writeLineComments(12, SHA_A, [onLine(2)], own)).outcomes).toEqual([
      { kind: "written", ref: "gitlab:note/3002" },
    ]);

    expect(calls(dir)).toEqual([
      ...BEFORE_DRAFTS.slice(0, 3),
      [...DELETE, `${MR}/draft_notes/71`],
      [...DELETE, `${MR}/draft_notes/72`],
      ...BEFORE_DRAFTS.slice(3),
      DRAFT,
      PUBLISH,
      READ_BACK,
    ]);

    expect(gitLabNotes(dir).map((note) => note.body)).toEqual([onLine(2).body]);
  });

  test("a leftover draft that cannot be deleted stops the write before a draft is made: a publish would publish it", async () => {
    const dir = tempDir();

    const gitlab = await writer(dir, {
      drafts: [pendingDraft(71, onLine(4).body)],
      rules: { remove: FakeGitLab.BARE_500 },
    });

    expect((await gitlab.writeLineComments(12, SHA_A, [onLine(2)], own)).outcomes).toEqual([
      {
        kind: "failed",
        message:
          "not written: a draft comment that an earlier run of Kerpeten left on merge request 12 could not be deleted, and a publish would publish it: glab api failed (exit 1): glab: 500",
      },
    ]);

    expect(writes(dir)).toEqual(["DELETE draft_notes/71"]);
  });

  test("a draft the account wrote itself stops the write: it is not touched, no draft is made and nothing is published", async () => {
    const dir = tempDir();
    const theirs = [pendingDraft(71, "My own half-written review."), pendingDraft(72, onLine(4).body)];
    const gitlab = await writer(dir, { drafts: theirs });

    const message = `not written: ${ACCOUNT} has 1 draft comment on merge request 12 that Kerpeten did not write and that is not published yet; Kerpeten publishes its line comments together, and GitLab would publish that draft with them: publish or delete it on the page of the merge request and run again, or run Kerpeten with another account`;

    expect(await gitlab.writeLineComments(12, SHA_A, [onLine(2), onLine(3)], own)).toEqual({
      outcomes: [
        { kind: "failed", message },
        { kind: "failed", message },
      ],
      problems: [],
    });

    expect(calls(dir)).toEqual(BEFORE_DRAFTS.slice(0, 3));
    expect(gitLab(dir).drafts).toEqual(theirs);
  });

  test("drafts that could not all be read stop the write: what a publish would publish is not known", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { rules: { drafts: FakeGitLab.refusal(500, "Internal Server Error") } });

    expect((await gitlab.writeLineComments(12, SHA_A, [onLine(2)], own)).outcomes).toEqual([
      {
        kind: "failed",
        message: `not written: the draft comments of ${ACCOUNT} on merge request 12 could not all be read, so it is not known what a publish would publish: ${MR}/draft_notes: glab api failed (exit 1): glab: 500 Internal Server Error (HTTP 500)`,
      },
    ]);

    expect(gitLabWrites(dir)).toEqual([]);
  });

  test("a publish GitLab refuses wrote nothing: every drafted comment is not written, and the drafts are deleted", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { rules: { publish: FakeGitLab.refusal(403, "Forbidden") } });
    const message = `not written: GitLab does not let ${ACCOUNT} do this (HTTP 403): 403 Forbidden`;

    expect(await gitlab.writeLineComments(12, SHA_A, [onLine(2), onLine(9), onLine(3)], own)).toEqual({
      outcomes: [
        { kind: "failed", message },
        { kind: "refused", reason: "line 9 is in no hunk of the diff GitLab shows for the file" },
        { kind: "failed", message },
      ],
      problems: [],
    });

    expect(writes(dir)).toEqual([
      "POST draft_notes",
      "POST draft_notes",
      "POST draft_notes/bulk_publish",
      "DELETE draft_notes/3001",
      "DELETE draft_notes/3002",
    ]);

    expect(gitLab(dir).drafts).toEqual([]);
    expect(gitLabNotes(dir)).toEqual([]);
  });

  test("a publish GitLab fails at leaves it unknown whether the comments are written, and the drafts are left as they are", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { rules: { publish: FakeGitLab.BARE_500 } });
    const message = `it is not known whether GitLab wrote it: glab api failed (exit 1): glab: 500; ${AGAIN}`;

    expect(await gitlab.writeLineComments(12, SHA_A, [onLine(2), onLine(3)], own)).toEqual({
      outcomes: [
        { kind: "failed", message },
        { kind: "failed", message },
      ],
      problems: [],
    });

    expect(calls(dir).at(-1)).toEqual(PUBLISH);
    expect(gitLab(dir).drafts.map((draft) => draft.id)).toEqual([3001, 3002]);
  });

  test("after the time limit of the publish it is not known whether GitLab wrote the comments, and the message says so", async () => {
    const dir = tempDir();

    const gitlab = await writer(
      dir,
      { rules: { publish: { hangs: true } } },
      { bytes: PlatformLimits.READ_BYTES, ms: 1500 },
    );

    expect((await gitlab.writeLineComments(12, SHA_A, [onLine(2)], own)).outcomes).toEqual([
      {
        kind: "failed",
        message: `it is not known whether GitLab wrote it: glab did not finish within 1.5 seconds; ${AGAIN}`,
      },
    ]);
  });

  test("a comment whose note is not among the discussions after a publish that answered well is a failure that says so", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { rules: { lostLines: [3] } });

    expect(await gitlab.writeLineComments(12, SHA_A, [onLine(2), onLine(3)], own)).toEqual({
      outcomes: [
        { kind: "written", ref: "gitlab:note/3003" },
        {
          kind: "failed",
          message: `it is not known whether GitLab wrote it: GitLab published the drafts, but the note of this comment is not among the discussions of the merge request, and its draft is gone; ${AGAIN}`,
        },
      ],
      problems: [],
    });

    expect(calls(dir).slice(-2)).toEqual([READ_BACK, [...READ_ALL, `${MR}/draft_notes?per_page=100`]]);
  });

  test("a draft that is still a draft after the publish is not written: it is deleted, and its comment says so", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { rules: { leftLines: [3] } });

    expect(await gitlab.writeLineComments(12, SHA_A, [onLine(2), onLine(3)], own)).toEqual({
      outcomes: [
        { kind: "written", ref: "gitlab:note/3003" },
        {
          kind: "failed",
          message:
            "not written: GitLab published the other drafts and left the draft of this comment unpublished, as it does with a draft it has no place for",
        },
      ],
      problems: [],
    });

    expect(writes(dir).at(-1)).toBe("DELETE draft_notes/3002");
    expect(gitLab(dir).drafts).toEqual([]);
  });

  test("discussions that cannot be read back leave it unknown, with what glab said", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { rules: { readBack: FakeGitLab.refusal(502, "Bad Gateway") } });

    expect((await gitlab.writeLineComments(12, SHA_A, [onLine(2)], own)).outcomes).toEqual([
      {
        kind: "failed",
        message: `it is not known whether GitLab wrote it: GitLab published the drafts, but the notes could not all be read back to find the comment among them: ${MR}/discussions: glab api failed (exit 1): glab: 502 Bad Gateway (HTTP 502); ${AGAIN}`,
      },
    ]);

    expect(gitLabNotes(dir).map((note) => note.id)).toEqual([3002]);
  });

  test("a note is known among the notes of the account by its text, then by the marker its text ends with, and never a note of another account", async () => {
    const dir = tempDir();
    const marker = onLine(2).marker;
    const first = { file: "src/a.ts", startLine: 2, endLine: 2, body: `First finding.\n${marker}`, marker };
    const second = { ...first, body: `Second finding.\n${marker}` };

    const listed = [
      generalNote(90, first.body, "somebody-else"),
      generalNote(91, `GitLab changed the second text.\n${marker}\n`, "The-User"),
      generalNote(92, "No marker here."),
      generalNote(93, `${first.body}\n`),
    ];

    const readBack = { stdout: listed.map((entry) => `${JSON.stringify(entry)}\n`).join("") };
    const gitlab = await writer(dir, { rules: { readBack } });

    expect(await gitlab.writeLineComments(12, SHA_A, [first, second], own)).toEqual({
      outcomes: [
        { kind: "written", ref: "gitlab:note/93" },
        { kind: "written", ref: "gitlab:note/91" },
      ],
      problems: [],
    });
  });

  test("a glab that is signed out, one that is missing and an origin that is no GitLab project fail every comment with what to do", async () => {
    const signedOut = await writer(tempDir(), { rules: { drafts: FakeGitLab.refusal(401, "Unauthorized") } });

    expect((await signedOut.writeLineComments(12, SHA_A, [onLine(2)], own)).outcomes).toEqual([
      {
        kind: "failed",
        message:
          "not written: GitLab at gitlab.com did not accept the sign-in of glab (HTTP 401): run `glab auth login --hostname gitlab.com`, or correct the token in GITLAB_TOKEN when that variable is set, and run again",
      },
    ]);

    const dir = tempDir();

    const missing = await runComponent(
      TestGitLabCommentWriter,
      { repo: dir, glabCommand: join(dir, "no-glab-here"), glabLimits: LIMITS },
      { components: COMPONENTS },
    );

    const [outcome] = (await missing.writeLineComments(12, SHA_A, [onLine(2)], own)).outcomes;

    expect(outcome?.kind === "failed" ? outcome.message : "").toStartWith(
      "not written: glab, the GitLab CLI, is not found (",
    );

    const bare = tempDir("https://gitlab.com/shop.git");
    const noProject = await writer(bare);

    expect((await noProject.writeLineComments(12, SHA_A, [onLine(2)], own)).outcomes).toEqual([
      {
        kind: "failed",
        message:
          "not written: the origin remote names gitlab.com/shop, which is no GitLab project: a project is a namespace and a name, <namespace>/<name>",
      },
    ]);

    expect(calls(bare)).toEqual([]);
  });

  test("a number, a commit, a place or a text that cannot be right is refused before glab is called", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir);
    const noMarker = { ...onLine(2), body: "The marker is gone." };

    await expect(gitlab.writeLineComments(0, SHA_A, [onLine(2)], own)).rejects.toThrow("not a merge request number: 0");

    await expect(gitlab.writeLineComments(12, "HEAD", [onLine(2)], own)).rejects.toThrow(
      "a commit of 40 hex characters",
    );

    await expect(gitlab.writeLineComments(12, SHA_A, [onLine(1, 3)], own)).rejects.toThrow(
      "not the place of a line comment",
    );

    await expect(gitlab.writeLineComments(12, SHA_A, [noMarker], own)).rejects.toThrow("does not end with its marker");
    expect(calls(dir)).toEqual([]);
  });
});

describe("GitLab comment writer: what stands in the way of a write", () => {
  test("nothing does on a merge request without drafts, or with drafts of the review alone: one read says so", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { drafts: [pendingDraft(71, onLine(4).body)] });

    expect(await gitlab.blocked(12, own)).toBeUndefined();
    expect(await (await writer(tempDir())).blocked(12, own)).toBeUndefined();
    expect(calls(dir)).toEqual([[...READ_ALL, `${MR}/draft_notes?per_page=100`]]);
    expect(gitLab(dir).drafts.map((draft) => draft.id)).toEqual([71]);
  });

  test("drafts the account wrote itself do: the answer counts them and says what to do, and nothing is touched", async () => {
    const dir = tempDir();

    const drafts = [
      pendingDraft(71, "Mine."),
      pendingDraft(72, onLine(4).body),
      pendingDraft(73, `Also mine, with a marker in the middle.\n${onLine(4).marker}\nMore.`),
    ];

    const gitlab = await writer(dir, { drafts });

    expect(await gitlab.blocked(12, own)).toBe(
      `${ACCOUNT} has 2 draft comments on merge request 12 that Kerpeten did not write and that are not published yet; Kerpeten publishes its line comments together, and GitLab would publish those drafts with them: publish or delete them on the page of the merge request and run again, or run Kerpeten with another account`,
    );

    expect(gitLabWrites(dir)).toEqual([]);
    expect(gitLab(dir).drafts).toEqual(drafts);
  });

  test("drafts that cannot be read are a platform error: a sign-in GitLab does not accept, and a list that fails", async () => {
    const signedOut = await writer(tempDir(), { rules: { drafts: FakeGitLab.refusal(401, "Unauthorized") } });
    const failing = await writer(tempDir(), { rules: { drafts: FakeGitLab.BARE_500 } });

    await expect(signedOut.blocked(12, own)).rejects.toMatchObject({ name: "PlatformError", kind: "signed_out" });
    await expect(failing.blocked(12, own)).rejects.toBeInstanceOf(PlatformError);

    await expect(failing.blocked(12, own)).rejects.toThrow(
      `the draft comments of ${ACCOUNT} on merge request 12 could not all be read, so it is not known what a publish would publish: ${MR}/draft_notes: glab api failed (exit 1): glab: 500`,
    );
  });
});

describe("GitLab comment writer: the summary comment", () => {
  test("without a summary comment it makes a note, with the text on standard input", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir);

    expect(await gitlab.writeSummary(12, "## Kerpeten review\n\nNothing.")).toEqual({
      kind: "written",
      ref: "gitlab:note/3001",
      updated: false,
    });

    expect(gitLab(dir).calls).toEqual([
      {
        args: [...POST, `${MR}/notes`, ...FROM_STDIN],
        input: JSON.stringify({ body: "## Kerpeten review\n\nNothing." }),
      },
    ]);

    expect(gitLabNotes(dir).map((note) => [note.id, note.type, note.body])).toEqual([
      [3001, null, "## Kerpeten review\n\nNothing."],
    ]);
  });

  test("with the ref of the summary comment it updates that note and makes no other", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir, { discussions: [generalNote(77, "old text")] });

    expect(await gitlab.writeSummary(12, "new text", "gitlab:note/77")).toEqual({
      kind: "written",
      ref: "gitlab:note/77",
      updated: true,
    });

    expect(gitLab(dir).calls).toEqual([
      { args: [...PUT, `${MR}/notes/77`, ...FROM_STDIN], input: JSON.stringify({ body: "new text" }) },
    ]);

    expect(gitLabNotes(dir).map((note) => [note.id, note.body])).toEqual([[77, "new text"]]);
  });

  test("a ref of another platform or of no form is refused before glab is called", async () => {
    const dir = tempDir();
    const gitlab = await writer(dir);
    const wrong = "the summary comment of a merge request is a note of it, which";

    await expect(gitlab.writeSummary(12, "text", "github:issue_comment/77")).rejects.toThrow(
      `${wrong} github:issue_comment/77 is not`,
    );

    await expect(gitlab.writeSummary(12, "text", "github:review/77")).rejects.toThrow(
      `${wrong} github:review/77 is not`,
    );

    await expect(gitlab.writeSummary(12, "text", "gitlab:note/77/../../notes/1")).rejects.toThrow(
      "not a comment reference",
    );

    await expect(gitlab.writeSummary(0, "text")).rejects.toThrow("not a merge request number: 0");
    expect(calls(dir)).toEqual([]);
  });

  test("a summary GitLab refuses wrote nothing; one it fails at, and one it answers without a note, leave it unknown", async () => {
    const refused = FakeGitLab.refusal(400, 'Bad request - Note {:note=>["can\'t be blank"]}');
    const invalid = await writer(tempDir(), { rules: { summary: refused } });

    expect(await invalid.writeSummary(12, "text")).toEqual({
      kind: "failed",
      message:
        'not written: GitLab refused the request (HTTP 400): 400 Bad request - Note {:note=>["can\'t be blank"]}',
    });

    const failing = await writer(tempDir(), { rules: { summary: FakeGitLab.refusal(500, "Internal Server Error") } });

    expect(await failing.writeSummary(12, "text", "gitlab:note/77")).toEqual({
      kind: "failed",
      message: `it is not known whether GitLab wrote it: glab api failed (exit 1): 500 Internal Server Error; ${AGAIN}`,
    });

    const quickAction = { stdout: '{"commands_changes":{},"summary":["Changed the title."]}\n' };
    const acted = await writer(tempDir(), { rules: { summary: quickAction } });

    expect(await acted.writeSummary(12, "text")).toEqual({
      kind: "failed",
      message: `it is not known whether GitLab wrote it: glab ended without an error, but its answer does not name what GitLab made; ${AGAIN}`,
    });
  });

  test("an update GitLab does not let this account make, and one of a note that is gone, are refused and change nothing", async () => {
    const dir = tempDir();
    const theirs = generalNote(77, "their text", "another-account");
    const gitlab = await writer(dir, { discussions: [theirs], rules: { foreignNotes: [77] } });

    expect(await gitlab.writeSummary(12, "new text", "gitlab:note/77")).toEqual({
      kind: "refused",
      reason: `not written: GitLab does not let ${ACCOUNT} do this (HTTP 403): 403 Forbidden`,
    });

    expect(await gitlab.writeSummary(12, "new text", "gitlab:note/78")).toEqual({
      kind: "refused",
      reason: `not written: GitLab did not find what the write is for (HTTP 404): merge request 12, the comment or the draft was removed, or ${ACCOUNT} may not write to acme/shop`,
    });

    expect(gitLab(dir).discussions).toEqual([theirs]);
  });

  test("a new summary comment GitLab does not let this account make is a failed write, not a refused update", async () => {
    const denied = await writer(tempDir(), { rules: { summary: FakeGitLab.refusal(403, "Forbidden") } });

    expect(await denied.writeSummary(12, "text")).toEqual({
      kind: "failed",
      message: `not written: GitLab does not let ${ACCOUNT} do this (HTTP 403): 403 Forbidden`,
    });
  });
});
