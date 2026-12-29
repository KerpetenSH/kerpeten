import type { KnownFindingDto } from "../../../api/types/api.generated.ts";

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

/** What the backend answers a request with: its status and body, or the reason why there is none. */
export type BackendAnswer =
  | { readonly ok: true; readonly status: number; readonly body: string }
  | { readonly ok: false; readonly reason: string };

/** A finding the team turned down on an earlier merge request. The texts are outside data. */
export type RememberedFinding = Pick<KnownFindingDto, "fingerprint" | "title" | "file" | "reason">;

/** `truncated` says that the project has more known findings than the backend gives. */
export type ContextOutcome =
  | { readonly ok: true; readonly known: readonly RememberedFinding[]; readonly truncated: boolean }
  | { readonly ok: false; readonly reason: string };

export type SendAttempt = SendOutcome & { readonly again?: boolean };
