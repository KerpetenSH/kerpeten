import { Capability, type ProcessSettings, Use } from "@kerpetensh/harness-kit";
import { GitLabPlatform } from "../../../src/capability/platform/GitLabPlatform.ts";
import type { PlatformReadLimits } from "../../../src/capability/platform/types/platform.ts";
import { TestRunKeys } from "../../app/TestRunKeys.ts";

@Capability({
  name: "gitlab-platform",
  description: "The GitLab platform with the command of the test run.",
  scope: "run",
})
export class TestGitLabPlatform extends GitLabPlatform {
  @Use(TestRunKeys.GLAB_COMMAND)
  private readonly glabCommand!: string;

  @Use(TestRunKeys.GLAB_LIMITS)
  private readonly glabLimits!: PlatformReadLimits;

  protected override readLimits(): PlatformReadLimits {
    return this.glabLimits;
  }

  protected override processSettings(): ProcessSettings {
    return { ...super.processSettings(), command: this.glabCommand };
  }
}
