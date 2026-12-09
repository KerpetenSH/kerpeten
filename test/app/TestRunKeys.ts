import { runKey } from "@kerpetensh/harness-kit";
import type { PlatformReadLimits } from "../../src/capability/platform/types/platform.ts";

export class TestRunKeys {
  public static readonly RG_COMMAND = runKey<string>("rgCommand");
  public static readonly TRACKED = runKey<readonly string[]>("tracked");
  public static readonly GH_COMMAND = runKey<string>("ghCommand");
  public static readonly GH_LIMITS = runKey<PlatformReadLimits>("ghLimits");
  public static readonly GLAB_COMMAND = runKey<string>("glabCommand");
  public static readonly GLAB_LIMITS = runKey<PlatformReadLimits>("glabLimits");
}
