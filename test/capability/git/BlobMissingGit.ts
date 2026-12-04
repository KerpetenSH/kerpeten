import { Git } from "../../../src/capability/git/Git.ts";
import type { BlobResult } from "../../../src/capability/git/types/git.ts";

export class BlobMissingGit extends Git {
  public override readBlob(): Promise<BlobResult> {
    return Promise.resolve({ kind: "missing" });
  }
}
