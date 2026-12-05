import type { Class } from "@asenajs/ioc";
import { cliSpec, ExitCode, HarnessApplication } from "@kerpetensh/harness-kit";
import { AiSdkAdapter, type AiSdkSettings, type ProviderAdapter } from "@kerpetensh/harness-kit/ai-sdk";
import { ChatGptOAuth } from "../capability/chatgpt/ChatGptOAuth.ts";
import { PermissionGroups } from "../capability/PermissionGroups.ts";
import { Cli } from "../cli/Cli.ts";
import type { CliOptions } from "../cli/types/cli.ts";
import type { ProviderLlm } from "../harnesses/types/harnesses.ts";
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

/** A start hook that fails throws its own error, not the container's `StartHookError`. */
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
    [Names.MODEL_CLIENTS]: options.createClient ?? modelClient,
    [Names.STDIN]: options.stdin ?? (() => Bun.stdin.stream()),
  };
}

function modelClient(settings: AiSdkSettings, adapter?: ProviderAdapter): ProviderLlm {
  const llm = AiSdkAdapter.fromSettings(settings, adapter);
  const provider = adapter ?? (settings.provider === "chatgpt" ? undefined : AiSdkAdapter.ADAPTERS[settings.provider]);

  return {
    provider: llm.provider,
    model: llm.model,
    start: (input) => llm.start(input),
    ...(provider === undefined ? {} : { contextWindow: (signal) => provider.contextWindow(settings, signal) }),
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
