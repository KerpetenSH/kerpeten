import { Capability, type ProcessSettings, Use } from "@kerpetensh/harness-kit";
import { GitLabCommentWriter } from "../../../src/capability/platform/GitLabCommentWriter.ts";
import type { PlatformReadLimits } from "../../../src/capability/platform/types/platform.ts";
import { TestRunKeys } from "../../app/TestRunKeys.ts";

@Capability({
  name: "gitlab-comment-writer",
  description: "The GitLab comment writer with the command of the test run.",
  scope: "run",
})
export class TestGitLabCommentWriter extends GitLabCommentWriter {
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
