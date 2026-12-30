import type { Class } from "@asenajs/ioc";
import { createCli, ExitCode, HarnessApplication } from "@kerpetensh/harness-kit";
import { AiSdkAdapter } from "@kerpetensh/harness-kit/ai-sdk";
import { ChatGptOAuth } from "../capability/chatgpt/ChatGptOAuth.ts";
import { PermissionGroups } from "../capability/PermissionGroups.ts";
import { otlpExporters } from "../capability/telemetry/telemetry-utils.ts";
import type { CliOptions } from "../cli/types/cli.ts";
import { HelpDetails } from "./HelpDetails.ts";
import { KerpetenApp } from "./KerpetenApp.ts";
import { Names } from "./Names.ts";
import type { Instances, StartedApp } from "./types/app.ts";
import { WiringLogger } from "./WiringLogger.ts";

const HELP: readonly string[] = ["--help", "-h", "help"];

const COMMAND_LINE = new RegExp(`^  ${KerpetenApp.NAME} ([a-z][a-z-]*)`);

export async function runKerpeten(
  options: CliOptions,
  argv: readonly string[],
  components?: readonly Class[],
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
    const [first = ""] = argv;

    if (!HELP.includes(first)) return await cli.run(argv);

    options.io.out(
      argv.includes(HelpDetails.OPTION) ? detailedUsage(cli.usage) : `${cli.usage}\n\n${HelpDetails.MORE}`,
    );

    return ExitCode.OK;
  } finally {
    const failed = await app.stop();

    if (failed > 0) reportAppError(options, new Error(`${failed} stop hooks of the container failed`));
  }
}

/** A start hook that fails throws its own error, not the container's `StartHookError`. */
export async function startKerpeten(options: CliOptions, components?: readonly Class[]): Promise<StartedApp> {
  const shared = {
    io: options.io,
    permissionGroups: PermissionGroups.SET,
    instances: { ...kerpetenInstances(options) },
    logger: new WiringLogger(),
  };

  const app = await HarnessApplication.create(
    components === undefined ? { ...shared, entries: KerpetenApp.COMMANDS } : { ...shared, components },
  );

  const cli = await createCli({
    name: KerpetenApp.NAME,
    version: KerpetenApp.VERSION,
    app,
    commands: KerpetenApp.COMMANDS,
    io: options.io,
  });

  await app.start();

  return { app, cli };
}

/** `usage` with the details of each command under its description, which is the line after the one that names it. */
function detailedUsage(usage: string): string {
  let command: string | undefined;

  return usage
    .split("\n")
    .flatMap((line) => {
      const details = command === undefined ? [] : (HelpDetails.ALL[command] ?? []);

      command = COMMAND_LINE.exec(line)?.[1];

      return [line, ...details.map((detail) => `      - ${detail}`)];
    })
    .join("\n");
}

function kerpetenInstances(options: CliOptions): Instances {
  return {
    [Names.ENV]: options.env,
    [Names.CWD]: options.cwd ?? process.cwd(),
    [Names.NOW]: options.now ?? Date.now,
    [Names.CHATGPT_ENDPOINTS]: options.chatgpt ?? ChatGptOAuth.PRODUCTION,
    [Names.MODEL_CLIENTS]: options.createClient ?? AiSdkAdapter.fromSettings,
    [Names.STDIN]: options.stdin ?? (() => Bun.stdin.stream()),
    [Names.TELEMETRY_EXPORTERS]: options.createExporters ?? otlpExporters,
  };
}

function reportAppError(options: CliOptions, error: unknown): void {
  const program = KerpetenApp.NAME;

  for (let link: unknown = error; link !== undefined; link = link instanceof Error ? link.cause : undefined) {
    const message = link instanceof Error ? link.message : String(link);

    for (const [index, line] of message.split("\n").entries())
      options.io.err(index === 0 ? `${program}: ${line}` : line);
  }
}
