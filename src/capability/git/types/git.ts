import type { ProcessResult } from "@kerpetensh/harness-kit";

export type ChangeStatus = "added" | "modified" | "deleted" | "renamed" | "copied" | "type_changed";

export interface ChangedFile {
  readonly status: ChangeStatus;
  readonly path: string;
  readonly oldPath?: string;
}

export interface DiffResult {
  readonly files: readonly ChangedFile[];
  readonly patch: string;
}

export interface PatchSection {
  readonly path: string;
  readonly text: string;
}

export type GitResult = ProcessResult;

/** Two commits hold the same entry when its kind and its id are the same. */
export interface TreeEntry {
  readonly kind: "file" | "link" | "other";
  readonly id: string;
}

/** An entry that is no blob, such as a submodule, has the size 0. */
export interface TreeFile {
  readonly path: string;
  readonly kind: TreeEntry["kind"];
  readonly size: number;
}

export type BlobResult =
  | { readonly kind: "blob"; readonly bytes: Buffer }
  | { readonly kind: "missing" }
  | { readonly kind: "too_large" };
