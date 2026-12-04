import { Git } from "../../../src/capability/git/Git.ts";
import type { BlobResult } from "../../../src/capability/git/types/git.ts";

/** A git that lists the files of a commit but cannot read any of them, as a repository with a broken object. */
export class BlobMissingGit extends Git {
  public override readBlob(): Promise<BlobResult> {
    return Promise.resolve({ kind: "missing" });
  }
}
