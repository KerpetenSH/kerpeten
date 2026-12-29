import type { Class } from "@asenajs/ioc";
import { discoverComponents } from "@kerpetensh/harness-kit";
import pkg from "../../package.json" with { type: "json" };
import { AuthCommand } from "../workflow/auth/AuthCommand.ts";
import { CapabilitiesCommand } from "../workflow/capabilities/CapabilitiesCommand.ts";
import { CollectCommand } from "../workflow/collect/CollectCommand.ts";
import { InitCommand } from "../workflow/init/InitCommand.ts";
import { ReplayCommand } from "../workflow/replay/ReplayCommand.ts";
import { ReviewCommand } from "../workflow/review-command/ReviewCommand.ts";
import { SelfCheckCommand } from "../workflow/self-check/SelfCheckCommand.ts";
import { SendRunCommand } from "../workflow/send-run/SendRunCommand.ts";

export class KerpetenApp {
  public static readonly NAME = "kerpeten";

  public static readonly VERSION = pkg.version;

  public static readonly COMMANDS = [
    InitCommand,
    ReviewCommand,
    CollectCommand,
    SendRunCommand,
    ReplayCommand,
    AuthCommand,
    SelfCheckCommand,
    CapabilitiesCommand,
  ] as const;

  public static readonly COMPONENTS: readonly Class[] = discoverComponents(KerpetenApp.COMMANDS);
}
