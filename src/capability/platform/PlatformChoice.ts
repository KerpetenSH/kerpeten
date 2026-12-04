import { RunService, RunValue, Use } from "@kerpetensh/harness-kit";
import { ConfigLoader } from "../config/ConfigLoader.ts";
import { GitHubCommentWriter } from "./GitHubCommentWriter.ts";
import { GitHubPlatform } from "./GitHubPlatform.ts";
import { GitLabCommentWriter } from "./GitLabCommentWriter.ts";
import { GitLabPlatform } from "./GitLabPlatform.ts";
import { OriginProject } from "./OriginProject.ts";
import { PlatformChoiceError } from "./PlatformChoiceError.ts";
import type { Platform, PlatformKind, PlatformWriter } from "./types/platform.ts";

/**
 * Chooses the run's platform once: the `platform` key of `.kerpeten.yml`, else the `origin` host, `github.com` or
 * `gitlab.com`. Any other host is a `PlatformChoiceError`.
 */
@RunService("kerpeten:platform-choice")
export class PlatformChoice {
  private static readonly HOSTS: ReadonlyMap<string, PlatformKind> = new Map<string, PlatformKind>([
    ["github.com", "github"],
    ["gitlab.com", "gitlab"],
  ]);

  private static readonly HINT = `set \`platform: github\` or \`platform: gitlab\` in ${ConfigLoader.CONFIG_FILE}`;

  @Use(OriginProject)
  private readonly origin!: OriginProject;

  @Use(GitHubPlatform)
  private readonly github!: GitHubPlatform;

  @Use(GitLabPlatform)
  private readonly gitlab!: GitLabPlatform;

  @Use(GitHubCommentWriter)
  private readonly githubWriter!: GitHubCommentWriter;

  @Use(GitLabCommentWriter)
  private readonly gitlabWriter!: GitLabCommentWriter;

  @RunValue("platform")
  private readonly configured!: PlatformKind | undefined;

  private chosen: Promise<PlatformKind> | undefined;

  public kind(): Promise<PlatformKind> {
    this.chosen ??= this.choose();

    return this.chosen;
  }

  public async platform(): Promise<Platform> {
    const platforms: Readonly<Record<PlatformKind, Platform>> = { github: this.github, gitlab: this.gitlab };

    return platforms[await this.kind()];
  }

  public async writer(): Promise<PlatformWriter> {
    const writers: Readonly<Record<PlatformKind, PlatformWriter>> = {
      github: this.githubWriter,
      gitlab: this.gitlabWriter,
    };

    return writers[await this.kind()];
  }

  /** The account the review runs as: the login on GitHub, the username on GitLab. */
  public async account(): Promise<string> {
    return (await this.kind()) === "github" ? this.github.account() : this.gitlab.account();
  }

  private async choose(): Promise<PlatformKind> {
    const { configured } = this;

    if (configured !== undefined) return configured;

    const { host } = await this.origin.project();
    const kind = PlatformChoice.HOSTS.get(host);

    if (kind === undefined) {
      throw new PlatformChoiceError(
        `the origin remote is on ${host}, which is neither github.com nor gitlab.com: ${PlatformChoice.HINT}`,
      );
    }

    return kind;
  }
}
