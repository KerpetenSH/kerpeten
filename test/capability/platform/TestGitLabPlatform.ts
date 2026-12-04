import { Capability, type ProcessSettings, RunValue } from "@kerpetensh/harness-kit";
import { GitLabPlatform } from "../../../src/capability/platform/GitLabPlatform.ts";
import type { PlatformReadLimits } from "../../../src/capability/platform/types/platform.ts";

@Capability({
  name: "gitlab-platform",
  description: "The GitLab platform with the command of the test run.",
  scope: "run",
})
export class TestGitLabPlatform extends GitLabPlatform {
  @RunValue("glabCommand")
  private readonly glabCommand!: string;

  @RunValue("glabLimits")
  private readonly glabLimits!: PlatformReadLimits;

  protected override readLimits(): PlatformReadLimits {
    return this.glabLimits;
  }

  protected override processSettings(): ProcessSettings {
    return { ...super.processSettings(), command: this.glabCommand };
  }
}
