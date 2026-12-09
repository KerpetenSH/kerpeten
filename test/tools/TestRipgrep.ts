import { Capability, type ProcessSettings, Use } from "@kerpetensh/harness-kit";
import { Permission } from "../../src/capability/Permission.ts";
import { RipgrepSearch } from "../../src/capability/repo/RipgrepSearch.ts";
import { TestRunKeys } from "../app/TestRunKeys.ts";

@Capability({
  name: "ripgrep",
  description: "Ripgrep with the command of the test run.",
  permission: Permission.REPO_SEARCH,
  scope: "run",
})
export class TestRipgrep extends RipgrepSearch {
  public static built = 0;

  @Use(TestRunKeys.RG_COMMAND)
  private readonly rgCommand!: string;

  public constructor() {
    super();
    TestRipgrep.built++;
  }

  protected override processSettings(): ProcessSettings {
    return { ...super.processSettings(), command: this.rgCommand };
  }
}
