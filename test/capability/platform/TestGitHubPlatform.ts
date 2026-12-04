import { Capability, type ProcessSettings, RunValue } from "@kerpetensh/harness-kit";
import { GitHubPlatform } from "../../../src/capability/platform/GitHubPlatform.ts";
import type { PlatformReadLimits } from "../../../src/capability/platform/types/platform.ts";

@Capability({
  name: "github-platform",
  description: "The GitHub platform with the command of the test run.",
  scope: "run",
})
export class TestGitHubPlatform extends GitHubPlatform {
  @RunValue("ghCommand")
  private readonly ghCommand!: string;

  @RunValue("ghLimits")
  private readonly ghLimits!: PlatformReadLimits;

  protected override readLimits(): PlatformReadLimits {
    return this.ghLimits;
  }

  protected override processSettings(): ProcessSettings {
    return { ...super.processSettings(), command: this.ghCommand };
  }
}
