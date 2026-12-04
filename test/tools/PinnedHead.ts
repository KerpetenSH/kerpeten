import { HeadCommit } from "../../src/capability/git/HeadCommit.ts";

export class PinnedHead extends HeadCommit {
  public override get sha(): string {
    return "0".repeat(40);
  }
}
