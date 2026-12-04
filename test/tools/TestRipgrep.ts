import { Capability, type ProcessSettings, RunValue } from "@kerpetensh/harness-kit";
import { Permission } from "../../src/capability/Permission.ts";
import { RipgrepSearch } from "../../src/capability/repo/RipgrepSearch.ts";

/** Ripgrep whose command the run's values give, so a test can put a script in its place. */
@Capability({
  name: "ripgrep",
  description: "Ripgrep with the command of the test run.",
  permission: Permission.REPO_SEARCH,
  scope: "run",
})
export class TestRipgrep extends RipgrepSearch {
  public static built = 0;

  @RunValue("rgCommand")
  private readonly rgCommand!: string;

  public constructor() {
    super();
    TestRipgrep.built++;
  }

  protected override processSettings(): ProcessSettings {
    return { ...super.processSettings(), command: this.rgCommand };
  }
}
