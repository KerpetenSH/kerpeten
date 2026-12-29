import type {
  KnownFindingDto,
  PostedFindingDto,
  ReviewBundleResponse,
  SkillDetailResponse,
  SkillFileContentResponse,
} from "../../../api/types/api.generated.ts";

export interface BackendAccess {
  readonly url: string;
  readonly token: string;
}

/** `none`: the user set no backend. `invalid`: what is set cannot be used, and `problem` says why. */
export type BackendSettingsResult =
  | { readonly kind: "set"; readonly access: BackendAccess }
  | { readonly kind: "none" }
  | { readonly kind: "invalid"; readonly problem: string };

/** `duplicate` says that the backend had the record already. */
export type SendOutcome =
  | { readonly ok: true; readonly duplicate: boolean }
  | { readonly ok: false; readonly reason: string };

export interface BackendRequest {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly body?: string;
}

export interface FailedAnswer {
  readonly ok: false;
  readonly reason: string;
}

export interface GivenAnswer {
  readonly ok: true;
  readonly status: number;
  readonly body: string;
}

/** What the backend answers a request with: its status and body, or the reason why there is none. */
export type BackendAnswer = GivenAnswer | FailedAnswer;

export type AnswerOf<T> = { readonly ok: true; readonly value: T } | FailedAnswer;

/** What the organization sets for the project: its settings, review rules and skills. */
export type CentralSettings = Pick<
  ReviewBundleResponse,
  "config" | "enforcement_mode" | "locked_paths" | "review_md"
> & { readonly skills: readonly CentralSkill[] };

export type CentralSkill = Pick<
  ReviewBundleResponse["skills"][number],
  "id" | "name" | "description" | "content_hash" | "body_size" | "files"
>;

export type SkillText = Pick<SkillDetailResponse, "body" | "content_hash">;

export type SkillFileText = Pick<SkillFileContentResponse, "content">;

/** A finding that a review wrote to a merge request, with the commit and the lines it was written on. */
export type PostedFinding = Pick<
  PostedFindingDto,
  "fingerprint" | "comment_ref" | "file" | "start_line" | "end_line" | "head_sha"
>;

/** A merge request with a run after its last closing record. */
export interface PendingMergeRequest {
  readonly mr: number;
  readonly posted: readonly PostedFinding[];
}

export type PendingOutcome = { readonly ok: true; readonly items: readonly PendingMergeRequest[] } | FailedAnswer;

/** A finding the team turned down on an earlier merge request. The texts are outside data. */
export type RememberedFinding = Pick<KnownFindingDto, "fingerprint" | "title" | "file" | "reason">;

/** `truncated` says that the project has more known findings than the backend gives. */
export type ContextOutcome =
  | { readonly ok: true; readonly known: readonly RememberedFinding[]; readonly truncated: boolean }
  | { readonly ok: false; readonly reason: string };
