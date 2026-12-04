import { Git } from "../../../src/capability/git/Git.ts";

/** A git that fails when it is asked whether it has a commit: a test gives it to show that nobody asks. */
export class CommitRefusingGit extends Git {
  public override hasCommit(commit: string): Promise<boolean> {
    return Promise.reject(new Error(`git was asked for the commit ${commit}`));
  }
}
