import { Git } from "../../../src/capability/git/Git.ts";
import type { TreeEntry } from "../../../src/capability/git/types/git.ts";

export class TreeFailingGit extends Git {
  private readonly error: Error;

  public constructor(error: Error) {
    super();
    this.error = error;
  }

  public override treeEntry(): Promise<TreeEntry | undefined> {
    return Promise.reject(this.error);
  }
}
