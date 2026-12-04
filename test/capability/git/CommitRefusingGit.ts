import { Git } from "../../../src/capability/git/Git.ts";

export class CommitRefusingGit extends Git {
  public override hasCommit(commit: string): Promise<boolean> {
    return Promise.reject(new Error(`git was asked for the commit ${commit}`));
  }
}
