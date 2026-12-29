import { Inject, Service } from "@asenajs/ioc";
import { ExitCode, type KitInstances, KitNames, type StepContext } from "@kerpetensh/harness-kit";
import { terminalLine } from "../../../text/text-utils.ts";
import type { CollectResult } from "../types/collect.ts";

@Service()
export class CollectPrintStep {
  @Inject(KitNames.IO)
  private readonly io!: KitInstances[KitNames.IO];

  public execute({ collected }: CollectResult, context: StepContext) {
    if (collected.length === 0) this.io.out("no merge request to collect");

    for (const { mr, outcome, text } of collected) {
      if (outcome === "failed") context.command.report(`#${mr} not collected: ${terminalLine(text)}`);
      else this.io.out(`#${mr} ${terminalLine(text)}`);
    }

    return { code: collected.some((item) => item.outcome === "failed") ? ExitCode.FAILED : ExitCode.OK };
  }
}
