import { terminalLine } from "../../text/text-utils.ts";
import { PlatformError } from "./PlatformError.ts";
import type { RemoteProject } from "./RemoteProject.ts";
import type { PlatformExit, PlatformStop } from "./types/platform.ts";

const MS_PER_SECOND = 1000;

const GH_NOT_SIGNED_IN_EXIT = 4;

const GLAB_ERROR_TITLE = /^ERROR /;

/**
 * Why a call of gh failed. gh ends with 4 when it is signed in to no host; a host it is not signed in to, beside
 * others it is, gets the request without a sign-in, which GitHub answers with 401 or, for a repository that is not
 * public, with 404.
 */
export function githubFailure(result: PlatformExit, number: number, project: RemoteProject): PlatformError {
  const stderr = terminalLine(result.stderr);

  if (result.exitCode === GH_NOT_SIGNED_IN_EXIT || stderr.includes("HTTP 401")) {
    return new PlatformError(
      "signed_out",
      `gh is not signed in to ${project.host}: run \`gh auth login --hostname ${project.host}\` and run again`,
    );
  }

  if (stderr.includes("HTTP 404")) {
    return new PlatformError(
      "not_found",
      `pull request ${number} was not found in ${project.name}, the repository of the origin remote: check the number, and that gh is signed in to ${project.host} with an account that can read the repository; a pull request of another repository, such as the one a fork was made from, is not read`,
    );
  }

  return new PlatformError(
    "failed",
    `gh api failed (exit ${result.exitCode}): ${stderr === "" ? "it gave no error text" : stderr}`,
  );
}

/** What a call that was stopped at a limit says, after the name of what was asked for. */
export function githubStopped(read: PlatformStop): string {
  if (read.kind === "too_large") return `gh printed more than ${read.bytes} bytes, and the read stopped there`;

  return `gh did not finish within ${read.ms / MS_PER_SECOND} seconds, and the read stopped there`;
}

/**
 * Why a call of glab failed. glab sends the request without a sign-in to a host it is not signed in to, and keeps
 * a token of the environment from a host it does not know; GitLab answers that with 401, or with 404 for a project
 * that is not public.
 */
export function gitlabFailure(result: PlatformExit, number: number, project: RemoteProject): PlatformError {
  const stderr = gitlabSaid(result);
  const signIn = `\`glab auth login --hostname ${project.host}\``;

  if (stderr.includes("HTTP 401")) {
    return new PlatformError(
      "signed_out",
      `GitLab at ${project.host} did not accept the sign-in of glab (HTTP 401): run ${signIn}, or correct the token in GITLAB_TOKEN when that variable is set, and run again`,
    );
  }

  if (stderr.includes("HTTP 404")) {
    return new PlatformError(
      "not_found",
      `merge request ${number} was not found in ${project.name}, the project of the origin remote: check the number; GitLab gives the same answer for a private project that glab cannot read, so check too that glab is signed in to ${project.host} (${signIn}) with an account that can read the project; a merge request of another project, such as the one a fork was made from, is not read`,
    );
  }

  return new PlatformError(
    "failed",
    `glab api failed (exit ${result.exitCode}): ${stderr === "" ? "it gave no error text" : stderr}`,
  );
}

/** What glab wrote to stderr for a call that ended, on one line that is safe for a terminal, without its error title. */
export function gitlabSaid(result: PlatformExit): string {
  return terminalLine(result.stderr).replace(GLAB_ERROR_TITLE, "");
}

/** What a call that was stopped at a limit says, after the name of what was asked for. */
export function gitlabStopped(read: PlatformStop): string {
  if (read.kind === "too_large") return `glab printed more than ${read.bytes} bytes, and the read stopped there`;

  return `glab did not finish within ${read.ms / MS_PER_SECOND} seconds, and the read stopped there`;
}
