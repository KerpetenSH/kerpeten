import { RunService, Use } from "@kerpetensh/harness-kit";
import { Git } from "../git/Git.ts";
import { PlatformError } from "./PlatformError.ts";
import { RemoteProject } from "./RemoteProject.ts";

/**
 * The project the `origin` remote names, read once per run. A repository without an `origin` remote, or one that names
 * no project, is a `PlatformError`.
 */
@RunService("kerpeten:origin-project")
export class OriginProject {
  @Use(Git)
  private readonly git!: Git;

  private read: Promise<RemoteProject> | undefined;

  public project(): Promise<RemoteProject> {
    this.read ??= this.find();

    return this.read;
  }

  private async find(): Promise<RemoteProject> {
    const url = await this.git.originUrl();

    if (url === undefined) {
      throw new PlatformError(
        "no_repository",
        "this repository has no origin remote: a review of a pull request or merge request reads it from the project of the origin remote, so add one with `git remote add origin <address of the project>`",
      );
    }

    return new RemoteProject(url);
  }
}
