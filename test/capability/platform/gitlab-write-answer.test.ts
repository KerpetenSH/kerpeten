import { describe, expect, test } from "bun:test";
import { GitLabWriteAnswer } from "../../../src/capability/platform/GitLabWriteAnswer.ts";
import { RemoteProject } from "../../../src/capability/platform/RemoteProject.ts";
import type { GitLabDraftResult, GitLabWriteResult } from "../../../src/capability/platform/types/gitlab.ts";
import type { PlatformRead } from "../../../src/capability/platform/types/platform.ts";
import { GITLAB_ORIGIN } from "./platform-utils.ts";

const target = { project: RemoteProject.parse(GITLAB_ORIGIN), number: 12 };

const AGAIN = "run again: what is already written is not written a second time";

const UNKNOWN = "it is not known whether GitLab wrote it:";

const ACCOUNT = "the account glab is signed in to gitlab.com with";

const LINE_CODE = `${"a".repeat(40)}_11_10`;

const UNNAMED = "glab ended without an error, but its answer does not name what GitLab made";

/** A call of glab that ended with `exitCode`, having printed `stdout` and written `stderr`. */
function exited(exitCode: number, stdout: unknown, stderr = ""): PlatformRead {
  const text = typeof stdout === "string" ? stdout : JSON.stringify(stdout);

  return { kind: "exited", exitCode, stdout: Buffer.from(text), stderr };
}

/** What glab gives for a request GitLab answered with `status` and the text `message`, as it was measured. */
function answered(status: number, message: string): PlatformRead {
  return exited(1, { message: `${status} ${message}` }, `glab: ${status} ${message} (HTTP ${status})\n`);
}

/** The kind of a write that was not made and the message of the failed write it is; a write that was made as it is. */
function shown(result: GitLabWriteResult<unknown> | GitLabDraftResult) {
  if (result.kind === "written" || result.kind === "unplaced") return result;

  return { kind: result.kind, message: GitLabWriteAnswer.failure(result).message };
}

describe("GitLab write answer: what GitLab made", () => {
  test("a note glab printed with exit code 0 is written, with the note", () => {
    expect(GitLabWriteAnswer.note(exited(0, { id: 3001, body: "text", type: null }), target)).toEqual({
      kind: "written",
      answer: { id: 3001 },
    });
  });

  test("a draft GitLab found the place of is written, with the draft", () => {
    const draft = { id: 41, note: "text", line_code: LINE_CODE, position: { new_line: 11 } };

    expect(GitLabWriteAnswer.draft(exited(0, draft), target)).toEqual({
      kind: "written",
      answer: { id: 41, note: "text", line_code: LINE_CODE },
    });
  });

  test("a draft GitLab answers with line_code null has no place: GitLab made it all the same, and its id is given", () => {
    const draft = { id: 42, note: "text", line_code: null, position: {} };

    expect(GitLabWriteAnswer.draft(exited(0, draft), target)).toEqual({ kind: "unplaced", draft: 42 });
  });

  test("a write GitLab answers with nothing is written when glab ends with 0, whatever it printed", () => {
    expect(GitLabWriteAnswer.done(exited(0, ""), target)).toEqual({ kind: "written", answer: undefined });
    expect(GitLabWriteAnswer.done(exited(0, "\n"), target)).toEqual({ kind: "written", answer: undefined });
  });

  test("exit code 0 with an empty body, or with one that names nothing made, where GitLab answers with what it made, leaves it unknown", () => {
    const unknown = { kind: "unknown" as const, reason: UNNAMED };
    const quickAction = { commands_changes: {}, summary: ["Changed the title."] };

    expect(GitLabWriteAnswer.note(exited(0, ""), target)).toEqual(unknown);
    expect(GitLabWriteAnswer.note(exited(0, quickAction), target)).toEqual(unknown);
    expect(GitLabWriteAnswer.draft(exited(0, ""), target)).toEqual(unknown);
    expect(GitLabWriteAnswer.draft(exited(0, { id: 41, note: "text" }), target)).toEqual(unknown);
    expect(GitLabWriteAnswer.draft(exited(0, "<html>busy</html>"), target)).toEqual(unknown);

    expect(GitLabWriteAnswer.failure(unknown)).toEqual({ kind: "failed", message: `${UNKNOWN} ${UNNAMED}; ${AGAIN}` });
  });
});

describe("GitLab write answer: a request GitLab refused wrote nothing", () => {
  test("a 404 is denied: what the write is for is gone, or the account may not write", () => {
    const denied = {
      kind: "denied" as const,
      reason: `GitLab did not find what the write is for (HTTP 404): merge request 12, the comment or the draft was removed, or ${ACCOUNT} may not write to acme/shop`,
    };

    expect(GitLabWriteAnswer.note(answered(404, "Not found"), target)).toEqual(denied);
    expect(GitLabWriteAnswer.done(answered(404, "Not found"), target)).toEqual(denied);
    expect(GitLabWriteAnswer.draft(answered(404, "Not found"), target)).toEqual(denied);
    expect(GitLabWriteAnswer.failure(denied).message).toBe(`not written: ${denied.reason}`);
  });

  test("a 403 is denied, with GitLab's text", () => {
    expect(shown(GitLabWriteAnswer.note(answered(403, "Forbidden"), target))).toEqual({
      kind: "denied",
      message: `not written: GitLab does not let ${ACCOUNT} do this (HTTP 403): 403 Forbidden`,
    });
  });

  test("a 401 says how to sign in", () => {
    expect(shown(GitLabWriteAnswer.note(answered(401, "Unauthorized"), target))).toEqual({
      kind: "rejected",
      message:
        "not written: GitLab at gitlab.com did not accept the sign-in of glab (HTTP 401): run `glab auth login --hostname gitlab.com`, or correct the token in GITLAB_TOKEN when that variable is set, and run again",
    });
  });

  test("the 400 for an empty note, whose message looks like an object, is not written, with GitLab's text", () => {
    const read = exited(
      1,
      '{"message":"400 Bad request - Note {:note=>[\\"can\'t be blank\\"]}"}',
      'glab: 400 Bad request - Note {:note=>["can\'t be blank"]} (HTTP 400)\n',
    );

    expect(shown(GitLabWriteAnswer.note(read, target))).toEqual({
      kind: "rejected",
      message:
        'not written: GitLab refused the request (HTTP 400): 400 Bad request - Note {:note=>["can\'t be blank"]}',
    });
  });

  test("a message that is an object is shown as JSON", () => {
    const read = exited(1, { message: { note: ["can't be blank"] } }, "glab: Bad Request (HTTP 400)\n");

    expect(shown(GitLabWriteAnswer.draft(read, target))).toEqual({
      kind: "rejected",
      message: 'not written: GitLab refused the request (HTTP 400): {"note":["can\'t be blank"]}',
    });
  });

  test("a 429 says to wait and run again", () => {
    const read = exited(
      1,
      { message: { error: "This endpoint has been requested too many times. Try again later." } },
      "glab: 429 Too Many Requests (HTTP 429)\n",
    );

    expect(shown(GitLabWriteAnswer.draft(read, target))).toEqual({
      kind: "rejected",
      message: `not written: GitLab takes no more requests from ${ACCOUNT} for now (HTTP 429): wait a minute and run again; what is already written is not written a second time`,
    });
  });

  test("any other status from 400 to 499 is not written, also when only the body names it", () => {
    expect(shown(GitLabWriteAnswer.note(answered(422, "Unprocessable Entity"), target))).toEqual({
      kind: "rejected",
      message: "not written: GitLab refused the request (HTTP 422): 422 Unprocessable Entity",
    });

    expect(shown(GitLabWriteAnswer.note(exited(1, { message: "409 Conflict" }, "glab: failed\n"), target))).toEqual({
      kind: "rejected",
      message: "not written: GitLab refused the request (HTTP 409): 409 Conflict",
    });
  });

  test("GitLab's text is brought to one line without control characters and cut", () => {
    const long = `Bad\u001b[31m request\n${"x".repeat(600)}`;
    const result = GitLabWriteAnswer.note(exited(1, { message: long }, "glab: Bad request (HTTP 400)\n"), target);
    const reason = result.kind === "rejected" ? result.reason : "";

    expect(reason).toStartWith("GitLab refused the request (HTTP 400): Bad�[31m request xxx");
    expect(reason.length).toBe("GitLab refused the request (HTTP 400): ".length + GitLabWriteAnswer.MAX_TEXT);
  });
});

describe("GitLab write answer: when it is not known whether GitLab wrote", () => {
  test("the 500 glab prints as a bare status, on stdout and on stderr", () => {
    expect(shown(GitLabWriteAnswer.done(exited(1, "500", "glab: 500\n"), target))).toEqual({
      kind: "unknown",
      message: `${UNKNOWN} glab api failed (exit 1): glab: 500; ${AGAIN}`,
    });
  });

  test("the 500 glab prints with a message and (HTTP 500)", () => {
    const read = exited(1, '{"message":"500 Internal Server Error"}', "glab: 500 Internal Server Error (HTTP 500)\n");

    expect(shown(GitLabWriteAnswer.draft(read, target))).toEqual({
      kind: "unknown",
      message: `${UNKNOWN} glab api failed (exit 1): 500 Internal Server Error; ${AGAIN}`,
    });
  });

  test("an error without a status, as when the connection breaks, and one without any text", () => {
    const broken = '  Post "https://gitlab.com/api/v4/projects/acme%2Fshop/merge_requests/12/notes": EOF\n';

    expect(shown(GitLabWriteAnswer.note(exited(1, "", `   ERROR  \n${broken}`), target))).toEqual({
      kind: "unknown",
      message: `${UNKNOWN} glab api failed (exit 1): Post "https://gitlab.com/api/v4/projects/acme%2Fshop/merge_requests/12/notes": EOF; ${AGAIN}`,
    });

    expect(shown(GitLabWriteAnswer.note(exited(2, ""), target))).toEqual({
      kind: "unknown",
      message: `${UNKNOWN} glab api failed (exit 2): it gave no error text; ${AGAIN}`,
    });
  });

  test("a call that was stopped at its time limit or at its output limit", () => {
    const stdout = Buffer.from("");

    expect(shown(GitLabWriteAnswer.note({ kind: "timed_out", stdout, ms: 1500 }, target))).toEqual({
      kind: "unknown",
      message: `${UNKNOWN} glab did not finish within 1.5 seconds; ${AGAIN}`,
    });

    expect(shown(GitLabWriteAnswer.done({ kind: "too_large", stdout, bytes: 10 }, target))).toEqual({
      kind: "unknown",
      message: `${UNKNOWN} glab printed more than 10 bytes; ${AGAIN}`,
    });
  });

  test("a status that only looks like one is none: a number that goes on, and a status in the middle of a text", () => {
    expect(GitLabWriteAnswer.note(exited(1, "4041", "glab: 4041\n"), target).kind).toBe("unknown");

    expect(shown(GitLabWriteAnswer.note(exited(1, { message: "see 404" }, "glab: see 404\n"), target))).toEqual({
      kind: "unknown",
      message: `${UNKNOWN} glab api failed (exit 1): see 404; ${AGAIN}`,
    });
  });
});
