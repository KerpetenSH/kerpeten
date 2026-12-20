import { Inject } from "@asenajs/ioc";
import { Capability } from "@kerpetensh/harness-kit";
import { Names } from "../../app/Names.ts";
import type { Env, Instances } from "../../app/types/app.ts";
import { readJson } from "../../files/files-utils.ts";
import { safeJson } from "../../text/text-utils.ts";
import { GitHubPlatform } from "../platform/GitHubPlatform.ts";
import type { PlatformKind } from "../platform/types/platform.ts";
import { githubPullRequestEventSchema } from "./schemas/ci-schema.ts";
import type { CiMergeRequestResult } from "./types/ci.ts";

@Capability({
  name: "ci-merge-request",
  description:
    "Detects GitHub Actions or GitLab CI and reads the pull request or merge request number a CI pipeline runs for from the GitHub event file or CI_MERGE_REQUEST_IID.",
})
export class CiMergeRequest {
  public static readonly EVENT_NAME_VARIABLE = "GITHUB_EVENT_NAME";

  public static readonly EVENT_PATH_VARIABLE = "GITHUB_EVENT_PATH";

  public static readonly PULL_REQUEST_EVENTS: readonly string[] = ["pull_request", "pull_request_target"];

  public static readonly GITLAB_VARIABLE = "GITLAB_CI";

  public static readonly IID_VARIABLE = "CI_MERGE_REQUEST_IID";

  public static readonly MAX_EVENT_BYTES = 25_000_000;

  private static readonly NUMBER = /^[1-9][0-9]*$/;

  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  public runningIn(kind: PlatformKind): boolean {
    return kind === "github"
      ? this.env[GitHubPlatform.ACTIONS_VARIABLE] === "true"
      : this.env[CiMergeRequest.GITLAB_VARIABLE] === "true";
  }

  public read(): CiMergeRequestResult {
    return this.fromEnv(this.env);
  }

  private fromEnv(env: Env): CiMergeRequestResult {
    if (this.runningIn("github")) {
      const event = env[CiMergeRequest.EVENT_NAME_VARIABLE];

      if (event === undefined || !CiMergeRequest.PULL_REQUEST_EVENTS.includes(event)) {
        return { ok: true, mergeRequest: undefined };
      }

      return this.fromGitHubEvent(event, env[CiMergeRequest.EVENT_PATH_VARIABLE]);
    }

    const iid = env[CiMergeRequest.IID_VARIABLE];

    if (this.runningIn("gitlab") && iid !== undefined) return this.fromGitLab(iid);

    return { ok: true, mergeRequest: undefined };
  }

  private fromGitHubEvent(event: string, path: string | undefined): CiMergeRequestResult {
    const variable = CiMergeRequest.EVENT_PATH_VARIABLE;

    if (path === undefined || path === "") {
      return { ok: false, error: `${variable} is not set, so the event file of this ${event} event cannot be read` };
    }

    const file = readJson(path, CiMergeRequest.MAX_EVENT_BYTES);

    if (!file.ok) return { ok: false, error: `${variable} ${file.error}` };

    const parsed = githubPullRequestEventSchema.safeParse(file.value);

    if (!parsed.success) {
      return { ok: false, error: `${variable} ${path}: holds no pull_request.number of 1 or more` };
    }

    return { ok: true, mergeRequest: { number: parsed.data.pull_request.number, variable } };
  }

  private fromGitLab(value: string): CiMergeRequestResult {
    const variable = CiMergeRequest.IID_VARIABLE;
    const number = Number(value);

    if (!CiMergeRequest.NUMBER.test(value) || !Number.isSafeInteger(number)) {
      return { ok: false, error: `${variable} is ${safeJson(value)}, not the number of a merge request, 1 or more` };
    }

    return { ok: true, mergeRequest: { number, variable } };
  }
}
