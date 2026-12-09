import { Capability, type ProcessSettings, Use } from "@kerpetensh/harness-kit";
import { GitHubPlatform } from "../../../src/capability/platform/GitHubPlatform.ts";
import type { PlatformReadLimits } from "../../../src/capability/platform/types/platform.ts";
import { TestRunKeys } from "../../app/TestRunKeys.ts";

@Capability({
  name: "github-platform",
  description: "The GitHub platform with the command of the test run.",
  scope: "run",
})
export class TestGitHubPlatform extends GitHubPlatform {
  @Use(TestRunKeys.GH_COMMAND)
  private readonly ghCommand!: string;

  @Use(TestRunKeys.GH_LIMITS)
  private readonly ghLimits!: PlatformReadLimits;

  protected override readLimits(): PlatformReadLimits {
    return this.ghLimits;
  }

  protected override processSettings(): ProcessSettings {
    return { ...super.processSettings(), command: this.ghCommand };
  }
}
