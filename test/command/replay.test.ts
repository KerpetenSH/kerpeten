import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { ExitCode } from "@kerpetensh/harness-kit";
import { runKerpeten } from "../../src/app/app-utils.ts";
import { commit, sh, write } from "../capability/git/git-utils.ts";
import {
  fakeCli,
  fakeGitLab,
  GITLAB_ORIGIN,
  gitHub,
  gitLabNotes,
  gitLabWrites,
  mergeRequestJson,
} from "../capability/platform/platform-utils.ts";
import { contractProblems } from "../workflow/run-record/run-record-utils.ts";
import { backend, cleanUp, DIV, REVIEW, review, TOKEN, tempDir } from "./command-utils.ts";

afterEach(cleanUp);

/** Reviews a pull request on GitHub, then moves the repository to GitLab, where merge request 12 has the same commits. */
async function moved() {
  const reviewed = await review(REVIEW);
  const record = JSON.parse(readFileSync(reviewed.files[0] ?? "", "utf8"));
  const [comment] = gitHub(reviewed.bin).lineComments;

  sh(reviewed.dir, ["remote", "set-url", "origin", GITLAB_ORIGIN]);

  return { ...reviewed, record, body: comment?.body ?? "", gitlab: onGitLab(reviewed.head, reviewed.base) };
}

function onGitLab(sha: string, baseSha: string): string {
  const bin = tempDir();

  fakeGitLab(bin, {
    mergeRequest: mergeRequestJson({ sha, baseSha }),
    diffs: [{ diff: `@@ -1 +1,2 @@\n export const a = 1;\n+${DIV}\n` }],
  });

  fakeCli(bin, "gh", {});

  return bin;
}

async function replay(
  place: { readonly dir: string; readonly gitlab: string },
  record: unknown,
  more: readonly string[] = [],
  asked?: string,
) {
  const { run_id: held = "019a8f2e-7c41-7b3d-9a10-3f5e2c1d4b6a" } = (record ?? {}) as { run_id?: string };
  const runId = asked ?? held;
  const { url, requests } = backend(201, undefined, record === undefined ? {} : { [`/v1/runs/${runId}`]: record });
  const out: string[] = [];
  const err: string[] = [];

  const code = await runKerpeten(
    {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: {
        HOME: tempDir(),
        KERPETEN_BACKEND_URL: url,
        KERPETEN_BACKEND_TOKEN: TOKEN,
        PATH: `${place.gitlab}:${process.env.PATH ?? ""}`,
      },
      cwd: place.dir,
      createClient: () => {
        throw new Error("a replay calls no model");
      },
    },
    ["replay", "--run", runId, "--mr", "12", ...more],
  );

  const sent = requests.filter((request) => request.body !== "").map((request) => JSON.parse(request.body));

  return { code, out: out.join("\n"), err: err.join("\n"), sent };
}

function lineNotes(bin: string) {
  return gitLabNotes(bin).filter((note) => note.body.includes("kerpeten:finding"));
}

function summaries(bin: string) {
  return gitLabNotes(bin).filter((note) => note.body.includes("kerpeten:summary"));
}

describe("kerpeten replay", () => {
  test("writes the comments of a run on GitHub to a merge request on GitLab, word for word and without a model", async () => {
    const place = await moved();
    const result = await replay(place, place.record);

    expect(result.err).not.toContain(" ERROR ");
    expect(result.code).toBe(ExitCode.OK);
    expect(place.body).toContain("Division by zero");
    expect(lineNotes(place.gitlab).map((note) => note.body)).toEqual([place.body]);

    const [summary] = summaries(place.gitlab);

    expect(summary?.body).toContain(`Reviewed commit ${place.head}.`);

    expect(summary?.body).toContain(
      `This is a replay of run ${place.record.run_id}, which reviewed github pull request 12 on ${place.record.finished_at.slice(0, 10)}. No model was called.`,
    );

    expect(summary?.body).toContain(`<!-- kerpeten:summary v1 head=${place.head} -->`);
    expect(result.out).toContain(`replay: run ${place.record.run_id} of commit ${place.head} on merge request 12`);
    expect(result.out).toContain("- src/a.ts:2 Division by zero (line comment)");
  });

  test("sends the replay as a run of its own, with the new comments and no usage", async () => {
    const place = await moved();
    const { sent } = await replay(place, place.record);
    const [record] = sent;

    expect(sent).toHaveLength(1);
    expect(contractProblems(record)).toEqual([]);

    expect(record).toMatchObject({
      identity: { platform: { kind: "gitlab", host: "gitlab.com" }, project: { id: "4242" }, mr: 12 },
      head_sha: place.head,
      config_hash: place.record.config_hash,
      models: place.record.models,
      usage: [],
      replay_of: place.record.run_id,
    });

    expect(record.run_id).not.toBe(place.record.run_id);

    const { comment_ref: old, ...finding } = place.record.findings[0];

    expect(old).toStartWith("github:");
    expect(record.findings).toEqual([{ ...finding, comment_ref: expect.stringMatching(/^gitlab:/) }]);
  });

  test("a second replay writes no line comment again and updates the summary", async () => {
    const place = await moved();

    await replay(place, place.record);

    const again = await replay(place, place.record);

    expect(again.code).toBe(ExitCode.OK);
    expect(again.sent).toHaveLength(1);
    expect(again.out).toContain("comments: 0 line comments, 0 in the summary, 1 already written");
    expect(lineNotes(place.gitlab)).toHaveLength(1);
    expect(summaries(place.gitlab)).toHaveLength(1);
  });

  test("with --dry-run shows the comments and writes and sends nothing", async () => {
    const place = await moved();
    const result = await replay(place, place.record, ["--dry-run"]);

    expect(result.code).toBe(ExitCode.OK);
    expect(result.out).toContain("replay, nothing written (dry run)");
    expect(result.out).toContain("- src/a.ts:2 Division by zero (line comment)");

    for (const line of place.body.split("\n").filter((text) => text !== "")) expect(result.out).toContain(line);

    expect(result.out).toContain(`Reviewed commit ${place.head}. Line comments in this run: 1.`);
    expect(gitLabWrites(place.gitlab)).toEqual([]);
    expect(result.sent).toEqual([]);
  });

  test("a finding in a file that changed since goes to the summary", async () => {
    const place = await moved();

    write(place.dir, { "src/a.ts": `export const a = 1;\n\n${DIV}\n` });

    const gitlab = onGitLab(commit(place.dir, "one line down"), place.base);
    const result = await replay({ dir: place.dir, gitlab }, place.record);

    expect(result.code).toBe(ExitCode.OK);
    expect(lineNotes(gitlab)).toEqual([]);
    expect(summaries(gitlab)[0]?.body).toContain("Division by zero");
    expect(summaries(gitlab)[0]?.body).toContain(`head=${place.head} -->`);
  });

  test("a merge request without the reviewed commit gets nothing, and the error says why", async () => {
    const place = await moved();

    sh(place.dir, ["checkout", "-q", "-b", "other", place.base]);
    write(place.dir, { "src/b.ts": "export const b = 1;\n" });

    const gitlab = onGitLab(commit(place.dir, "something else"), place.base);
    const result = await replay({ dir: place.dir, gitlab }, place.record);

    expect(result.code).toBe(ExitCode.USAGE);
    expect(result.err).toContain(`merge request 12 does not contain the commit ${place.head}`);
    expect(gitLabWrites(gitlab)).toEqual([]);
    expect(result.sent).toEqual([]);
  });

  test("a run the backend does not have or gives in another shape is an error before anything is read or written", async () => {
    const place = await moved();
    const missing = await replay(place, undefined);

    expect(missing.code).toBe(ExitCode.FAILED);
    expect(missing.err).toContain("did not give the run 019a8f2e-7c41-7b3d-9a10-3f5e2c1d4b6a, so nothing was written");

    const odd = await replay(place, { ...place.record, findings: "none" });

    expect(odd.code).toBe(ExitCode.FAILED);
    expect(odd.err).toContain("the answer is no run record");

    const { run_id: id } = place.record;
    const other = await replay(place, { ...place.record, run_id: "019a8f2e-7c41-7b3d-9a10-3f5e2c1d4b6b" }, [], id);

    expect(other.code).toBe(ExitCode.FAILED);
    expect(other.err).toContain(`gave the run 019a8f2e-7c41-7b3d-9a10-3f5e2c1d4b6b for ${id}, so nothing was written`);
    expect(gitLabWrites(place.gitlab)).toEqual([]);
  });

  test("a wrong option is a usage error", async () => {
    const io = { out: () => {}, err: () => {} };

    for (const argv of [
      ["--mr", "1"],
      ["--run", "x", "--mr", "1"],
      ["--run", "019a8f2e-7c41-7b3d-9a10-3f5e2c1d4b6a"],
    ]) {
      expect(await runKerpeten({ io, env: {} }, ["replay", ...argv])).toBe(ExitCode.USAGE);
    }
  });
});
