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

export type SendAttempt = SendOutcome & { readonly again?: boolean };
