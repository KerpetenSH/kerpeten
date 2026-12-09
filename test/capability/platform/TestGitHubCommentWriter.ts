import { Capability, type ProcessSettings, Use } from "@kerpetensh/harness-kit";
import { GitHubCommentWriter } from "../../../src/capability/platform/GitHubCommentWriter.ts";
import type { PlatformReadLimits } from "../../../src/capability/platform/types/platform.ts";
import { TestRunKeys } from "../../app/TestRunKeys.ts";

@Capability({
  name: "github-comment-writer",
  description: "The GitHub comment writer with the command of the test run.",
  scope: "run",
})
export class TestGitHubCommentWriter extends GitHubCommentWriter {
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
