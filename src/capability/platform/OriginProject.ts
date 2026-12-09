import { Scope, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { Git } from "../git/Git.ts";
import { PlatformError } from "./PlatformError.ts";
import { RemoteProject } from "./RemoteProject.ts";

@Service({ name: "kerpeten:origin-project", scope: Scope.PROTOTYPE })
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
