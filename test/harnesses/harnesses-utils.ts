import { type Class, IocApplication } from "@asenajs/ioc";
import { Prompts } from "../../src/harnesses/Prompts.ts";
import { Logger } from "../../src/log/Logger.ts";
import { quietLogger } from "../test-utils.ts";
import { CapturingLogger } from "./CapturingLogger.ts";
import type { CapturedLine } from "./types/harnesses.ts";

export const log = new Logger({ level: "error", write: () => {} });

export function capturingLogger(): { readonly log: Logger; readonly lines: CapturedLine[] } {
  const lines: CapturedLine[] = [];

  return { log: new CapturingLogger(lines), lines };
}

export async function component<T>(target: Class<T>, components: readonly Class[]): Promise<T> {
  const app = await IocApplication.create({
    components: [Prompts, ...components],
    logger: quietLogger(),
  });

  await app.start();

  return app.resolve(target);
}
