import { runKey } from "@kerpetensh/harness-kit";
import type { PlatformKind } from "../capability/platform/types/platform.ts";
import type { Logger } from "../log/Logger.ts";

export class RunKeys {
  public static readonly REPO = runKey<string>("repo");
  public static readonly LOG = runKey<Logger>("log");
  public static readonly PLATFORM = runKey<PlatformKind | undefined>("platform");
  public static readonly PATH_ENV = runKey<string>("pathEnv");
}
