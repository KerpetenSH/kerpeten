import { Inject } from "@asenajs/ioc";
import { Capability, CapabilityBase } from "@kerpetensh/harness-kit";
import { Names } from "../../app/Names.ts";
import type { Env, Instances } from "../../app/types/app.ts";
import { readJson } from "../../files/files-utils.ts";
import { safeJson } from "../../text/text-utils.ts";
import { GitHubPlatform } from "../platform/GitHubPlatform.ts";
import { githubPullRequestEventSchema } from "./schemas/ci-schema.ts";
import type { CiMergeRequestResult } from "./types/ci.ts";

/**
 * Finds the number of the pull request or merge request a CI pipeline runs for, from the environment of the program.
 *
 * - GitHub Actions, `GITHUB_ACTIONS` is `true`: for the events `pull_request` and `pull_request_target`, which
 *   `GITHUB_EVENT_NAME` names, the number is `pull_request.number` of the event file `GITHUB_EVENT_PATH` names. For
 *   any other event there is no number.
 * - GitLab CI, `GITLAB_CI` is `true`: the number is `CI_MERGE_REQUEST_IID`, which only a merge request pipeline has.
 *   Without it there is no number.
 *
 * Outside both there is no number. An event file that is missing, cannot be read, is no JSON or holds no number of 1
 * or more is an error, and so is a `CI_MERGE_REQUEST_IID` that is no number of 1 or more; nothing falls back to no
 * number.
 */
@Capability({
  name: "ci-merge-request",
  description:
    "Reads the number of the pull request or merge request a CI pipeline runs for: from the event file of a GitHub Actions job for a pull request, or from CI_MERGE_REQUEST_IID of a GitLab merge request pipeline.",
})
export class CiMergeRequest extends CapabilityBase {
  public static readonly EVENT_NAME_VARIABLE = "GITHUB_EVENT_NAME";

  public static readonly EVENT_PATH_VARIABLE = "GITHUB_EVENT_PATH";

  public static readonly PULL_REQUEST_EVENTS: readonly string[] = ["pull_request", "pull_request_target"];

  public static readonly GITLAB_VARIABLE = "GITLAB_CI";

  public static readonly IID_VARIABLE = "CI_MERGE_REQUEST_IID";

  public static readonly MAX_EVENT_BYTES = 25_000_000;

  private static readonly NUMBER = /^[1-9][0-9]*$/;

  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  /** What `env` says of the pull request or merge request of its CI pipeline. */
  public static fromEnv(env: Env): CiMergeRequestResult {
    if (env[GitHubPlatform.ACTIONS_VARIABLE] === "true") {
      const event = env[CiMergeRequest.EVENT_NAME_VARIABLE];

      if (event === undefined || !CiMergeRequest.PULL_REQUEST_EVENTS.includes(event)) {
        return { ok: true, mergeRequest: undefined };
      }

      return CiMergeRequest.fromGitHubEvent(event, env[CiMergeRequest.EVENT_PATH_VARIABLE]);
    }

    const iid = env[CiMergeRequest.IID_VARIABLE];

    if (env[CiMergeRequest.GITLAB_VARIABLE] === "true" && iid !== undefined) return CiMergeRequest.fromGitLab(iid);

    return { ok: true, mergeRequest: undefined };
  }

  public read(): CiMergeRequestResult {
    return CiMergeRequest.fromEnv(this.env);
  }

  private static fromGitHubEvent(event: string, path: string | undefined): CiMergeRequestResult {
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

  private static fromGitLab(value: string): CiMergeRequestResult {
    const variable = CiMergeRequest.IID_VARIABLE;
    const number = Number(value);

    if (!CiMergeRequest.NUMBER.test(value) || !Number.isSafeInteger(number)) {
      return { ok: false, error: `${variable} is ${safeJson(value)}, not the number of a merge request, 1 or more` };
    }

    return { ok: true, mergeRequest: { number, variable } };
  }
}
