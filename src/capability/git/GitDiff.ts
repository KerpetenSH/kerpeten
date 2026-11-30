import { Capability, CapabilityBase, Use } from "@kerpetensh/harness-kit";
import { Git } from "./Git.ts";
import { assertRevision, parseNameStatus } from "./git-utils.ts";
import { Patch } from "./Patch.ts";
import type { DiffResult } from "./types/git.ts";

@Capability({
  name: "git-diff",
  description: "Builds the diff between two commits: the changed files and the whole patch.",
  scope: "run",
})
export class GitDiff extends CapabilityBase {
  private static readonly DIFF_OPTIONS: readonly string[] = [
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--no-relative",
    "--submodule=short",
    "--find-renames",
    "--unified=3",
    "--inter-hunk-context=0",
    "--src-prefix=a/",
    "--dst-prefix=b/",
  ];

  @Use(Git)
  private readonly git!: Git;

  /**
   * The whole diff from `base` to `head`: every changed file and the patch with a section for each, binary files
   * among them. Nothing is left out here; the change filter decides what a review reads.
   */
  public async between(base: string, head: string): Promise<DiffResult> {
    assertRevision(base);
    assertRevision(head);

    const names = await this.git.outputText([
      "diff",
      ...GitDiff.DIFF_OPTIONS,
      "--name-status",
      "-z",
      "--end-of-options",
      base,
      head,
      "--",
    ]);

    const patch = await this.git.outputText(["diff", ...GitDiff.DIFF_OPTIONS, "--end-of-options", base, head, "--"]);

    new Patch(patch).assertComplete();

    return { files: parseNameStatus(names), patch };
  }
}
