import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IocApplication } from "@asenajs/ioc";
import { Names } from "../../../src/app/Names.ts";
import type { Env } from "../../../src/app/types/app.ts";
import { CiMergeRequest } from "../../../src/capability/ci/CiMergeRequest.ts";
import type { CiMergeRequestResult } from "../../../src/capability/ci/types/ci.ts";
import { quietLogger } from "../../test-utils.ts";

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function eventFile(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), "kerpeten-ci-event-"));

  dirs.push(dir);

  const path = join(dir, "event.json");

  writeFileSync(path, text);

  return path;
}

async function ci(env: Env): Promise<CiMergeRequest> {
  const app = await IocApplication.create({
    components: [CiMergeRequest],
    instances: { [Names.ENV]: env },
    logger: quietLogger(),
  });

  await app.start();

  return app.resolve(CiMergeRequest);
}

async function read(env: Env): Promise<CiMergeRequestResult> {
  return (await ci(env)).read();
}

function github(event: string, path: string | undefined) {
  return {
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: event,
    ...(path === undefined ? {} : { GITHUB_EVENT_PATH: path }),
  };
}

describe("the merge request of a CI pipeline", () => {
  test("a GitHub Actions job for a pull_request or pull_request_target event has the number of its event file", async () => {
    const path = eventFile(JSON.stringify({ action: "synchronize", number: 7, pull_request: { number: 7 } }));

    for (const event of ["pull_request", "pull_request_target"]) {
      expect(await read(github(event, path))).toEqual({
        ok: true,
        mergeRequest: { number: 7, variable: "GITHUB_EVENT_PATH" },
      });
    }
  });

  test("a GitHub Actions job for a push, or with no event name, has no number and reads no event file", async () => {
    for (const env of [
      github("push", "/nowhere/event.json"),
      github("workflow_dispatch", "/nowhere/event.json"),
      { GITHUB_ACTIONS: "true", GITHUB_EVENT_PATH: "/nowhere/event.json" },
    ]) {
      expect(await read(env)).toEqual({ ok: true, mergeRequest: undefined });
    }
  });

  test("an event file that is not named, is missing, is no JSON or holds no pull request number of 1 or more is an error that names the variable and the file", async () => {
    const missing = join(tmpdir(), "kerpeten-ci-no-such-dir", "event.json");

    expect(await read(github("pull_request", undefined))).toEqual({
      ok: false,
      error: "GITHUB_EVENT_PATH is not set, so the event file of this pull_request event cannot be read",
    });

    expect(await read(github("pull_request_target", ""))).toEqual({
      ok: false,
      error: "GITHUB_EVENT_PATH is not set, so the event file of this pull_request_target event cannot be read",
    });

    expect(await read(github("pull_request", missing))).toEqual({
      ok: false,
      error: `GITHUB_EVENT_PATH ${missing}: cannot be read (ENOENT)`,
    });

    const broken = eventFile("{ not json");

    expect(await read(github("pull_request", broken))).toEqual({
      ok: false,
      error: `GITHUB_EVENT_PATH ${broken}: not valid JSON`,
    });

    for (const event of [
      {},
      { number: 7 },
      { pull_request: {} },
      { pull_request: { number: "7" } },
      { pull_request: { number: 0 } },
      { pull_request: { number: 1.5 } },
      [],
    ]) {
      const path = eventFile(JSON.stringify(event));

      expect(await read(github("pull_request", path))).toEqual({
        ok: false,
        error: `GITHUB_EVENT_PATH ${path}: holds no pull_request.number of 1 or more`,
      });
    }
  });

  test("a GitLab merge request pipeline has the number of CI_MERGE_REQUEST_IID", async () => {
    expect(await read({ GITLAB_CI: "true", CI_MERGE_REQUEST_IID: "12" })).toEqual({
      ok: true,
      mergeRequest: { number: 12, variable: "CI_MERGE_REQUEST_IID" },
    });
  });

  test("a GitLab pipeline without CI_MERGE_REQUEST_IID has no number", async () => {
    expect(await read({ GITLAB_CI: "true", CI_PIPELINE_SOURCE: "push" })).toEqual({
      ok: true,
      mergeRequest: undefined,
    });
  });

  test("a CI_MERGE_REQUEST_IID that is not a number of 1 or more is an error that names the variable and the value", async () => {
    for (const value of ["", "abc", "0", "-3", "1.5", " 12", "012", "99999999999999999999"]) {
      expect(await read({ GITLAB_CI: "true", CI_MERGE_REQUEST_IID: value })).toEqual({
        ok: false,
        error: `CI_MERGE_REQUEST_IID is ${JSON.stringify(value)}, not the number of a merge request, 1 or more`,
      });
    }
  });

  test("outside CI there is no number, whatever the other variables say", async () => {
    for (const env of [
      {},
      { GITHUB_EVENT_NAME: "pull_request", GITHUB_EVENT_PATH: "/nowhere/event.json" },
      { GITHUB_ACTIONS: "false", GITHUB_EVENT_NAME: "pull_request", GITHUB_EVENT_PATH: "/nowhere/event.json" },
      { CI_MERGE_REQUEST_IID: "12" },
      { GITLAB_CI: "false", CI_MERGE_REQUEST_IID: "12" },
    ]) {
      expect(await read(env)).toEqual({ ok: true, mergeRequest: undefined });
    }
  });

  test("runningIn matches only GITHUB_ACTIONS=true for github and GITLAB_CI=true for gitlab", async () => {
    const inGitHub = await ci({ GITHUB_ACTIONS: "true" });

    expect(inGitHub.runningIn("github")).toBe(true);
    expect(inGitHub.runningIn("gitlab")).toBe(false);

    const inGitLab = await ci({ GITLAB_CI: "true" });

    expect(inGitLab.runningIn("gitlab")).toBe(true);
    expect(inGitLab.runningIn("github")).toBe(false);

    for (const env of [
      {},
      { GITHUB_ACTIONS: "false" },
      { GITHUB_ACTIONS: "1" },
      { GITLAB_CI: "false" },
      { GITLAB_CI: "1" },
    ]) {
      const outside = await ci(env);

      expect(outside.runningIn("github")).toBe(false);
      expect(outside.runningIn("gitlab")).toBe(false);
    }
  });
});
