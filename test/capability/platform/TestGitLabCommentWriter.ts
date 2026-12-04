import { Capability, type ProcessSettings, RunValue } from "@kerpetensh/harness-kit";
import { GitLabCommentWriter } from "../../../src/capability/platform/GitLabCommentWriter.ts";
import type { PlatformReadLimits } from "../../../src/capability/platform/types/platform.ts";

@Capability({
  name: "gitlab-comment-writer",
  description: "The GitLab comment writer with the command of the test run.",
  scope: "run",
})
export class TestGitLabCommentWriter extends GitLabCommentWriter {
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
