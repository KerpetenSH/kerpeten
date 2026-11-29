/** The variable a CI pipeline gives the number of its pull request or merge request in. */
export type CiMergeRequestVariable = "GITHUB_EVENT_PATH" | "CI_MERGE_REQUEST_IID";

/** The number of the pull request or merge request a CI pipeline runs for, and the variable it came from. */
export interface CiMergeRequestNumber {
  readonly number: number;
  readonly variable: CiMergeRequestVariable;
}

/**
 * What the environment says of the pull request or merge request of a CI pipeline: its number, no number when the
 * program runs outside CI or for no pull request or merge request, or an error that names the variable and the reason.
 */
export type CiMergeRequestResult =
  | { readonly ok: true; readonly mergeRequest: CiMergeRequestNumber | undefined }
  | { readonly ok: false; readonly error: string };
