import { OnStart, Scope, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { Git } from "./Git.ts";

/**
 * The commit HEAD pointed at when the run first needed it, resolved once, so that every part of the run reads the same
 * commit.
 */
@Service({ name: "kerpeten:head-commit", scope: Scope.PROTOTYPE })
export class HeadCommit {
  @Use(Git)
  private readonly git!: Git;

  private pinned: string | undefined;

  public get sha(): string {
    if (this.pinned === undefined) throw new Error("HEAD is read before the run pinned it");

    return this.pinned;
  }

  @OnStart()
  public async pin(): Promise<void> {
    this.pinned = await this.git.resolveCommit("HEAD");
  }
}
