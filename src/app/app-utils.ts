import type { Class } from "@asenajs/ioc";
import { cliSpec, ExitCode, HarnessApplication } from "@kerpetensh/harness-kit";
import { AiSdkAdapter } from "@kerpetensh/harness-kit/ai-sdk";
import { ChatGptOAuth } from "../capability/chatgpt/ChatGptOAuth.ts";
import { PermissionGroups } from "../capability/PermissionGroups.ts";
import { Cli } from "../cli/Cli.ts";
import type { CliOptions } from "../cli/types/cli.ts";
import { KerpetenApp } from "./KerpetenApp.ts";
import { Names } from "./Names.ts";
import type { Instances, StartedApp } from "./types/app.ts";
import { WiringLogger } from "./WiringLogger.ts";

export async function runKerpeten(
  options: CliOptions,
  argv: readonly string[],
  components: readonly Class[] = KerpetenApp.COMPONENTS,
): Promise<number> {
  let started: StartedApp;

  try {
    started = await startKerpeten(options, components);
  } catch (error) {
    reportAppError(options, error);

    return ExitCode.FAILED;
  }

  const { app, cli } = started;

  try {
    return await cli.run(argv);
  } finally {
    const failed = await app.stop();

    if (failed > 0) reportAppError(options, new Error(`${failed} stop hooks of the container failed`));
  }
}

/**
 * Builds the container from the given components, takes the CLI from it and starts it; a start hook that fails
 * throws its own error, without the container's `StartHookError` around it. After the start only the kit's run build
 * resolves from the container: run components, once per run, and the singletons they take with `@Use`.
 */
export async function startKerpeten(options: CliOptions, components: readonly Class[]): Promise<StartedApp> {
  const app = await HarnessApplication.create({
    components,
    io: options.io,
    permissionGroups: PermissionGroups.SET,
    instances: { ...kerpetenInstances(options) },
    logger: new WiringLogger(),
  });

  const cli = await app.resolve(Cli);

  await app.start();

  return { app, cli };
}

function kerpetenInstances(options: CliOptions): Instances {
  return {
    [Names.ENV]: options.env,
    [Names.CWD]: options.cwd ?? process.cwd(),
    [Names.NOW]: options.now ?? Date.now,
    [Names.CHATGPT_ENDPOINTS]: options.chatgpt ?? ChatGptOAuth.PRODUCTION,
    [Names.MODEL_CLIENTS]:
      options.createClient ?? ((settings, adapter) => AiSdkAdapter.fromSettings(settings, adapter)),
    [Names.STDIN]: options.stdin ?? (() => Bun.stdin.stream()),
  };
}

function reportAppError(options: CliOptions, error: unknown): void {
  const program = cliSpec(Cli).name;

  for (let link: unknown = error; link !== undefined; link = link instanceof Error ? link.cause : undefined) {
    const message = link instanceof Error ? link.message : String(link);

    for (const [index, line] of message.split("\n").entries())
      options.io.err(index === 0 ? `${program}: ${line}` : line);
  }
}
