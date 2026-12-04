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

/** One file's part of a patch: the path the patch gives the file, and the text from its `diff --git` line on. */
export interface PatchSection {
  readonly path: string;
  readonly text: string;
}

export type GitResult = ProcessResult;

/**
 * What a path is in the tree of a commit: a regular file, a link, or another kind of entry such as a folder or a
 * submodule. `id` is the object id of the entry, so two commits hold the same entry when kind and id are the same.
 */
export interface TreeEntry {
  readonly kind: "file" | "link" | "other";
  readonly id: string;
}

/**
 * One entry below a folder in the tree of a commit: its path from the repository root, what it is, as `TreeEntry`
 * tells it, and the size of its blob in bytes. An entry that is no blob, such as a submodule, has the size 0.
 */
export interface TreeFile {
  readonly path: string;
  readonly kind: TreeEntry["kind"];
  readonly size: number;
}

export type BlobResult =
  | { readonly kind: "blob"; readonly bytes: Buffer }
  | { readonly kind: "missing" }
  | { readonly kind: "too_large" };
