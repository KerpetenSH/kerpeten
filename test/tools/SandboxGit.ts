import { Capability, Use } from "@kerpetensh/harness-kit";
import { Git } from "../../src/capability/git/Git.ts";
import { TestRunKeys } from "../app/TestRunKeys.ts";

@Capability({
  name: "git",
  description: "Git of a test sandbox, which lists the tracked files of the run's values.",
  scope: "run",
})
export class SandboxGit extends Git {
  @Use(TestRunKeys.TRACKED)
  private readonly listed!: readonly string[];

  public override trackedFiles(): Promise<string[]> {
    return Promise.resolve([...this.listed].sort());
  }
}
