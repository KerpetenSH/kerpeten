export type CiMergeRequestVariable = "GITHUB_EVENT_PATH" | "CI_MERGE_REQUEST_IID";

export interface CiMergeRequestNumber {
  readonly number: number;
  readonly variable: CiMergeRequestVariable;
}

export type CiMergeRequestResult =
  | { readonly ok: true; readonly mergeRequest: CiMergeRequestNumber | undefined }
  | { readonly ok: false; readonly error: string };
