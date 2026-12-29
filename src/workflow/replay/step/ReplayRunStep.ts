import { Inject, Service } from "@asenajs/ioc";
import { ExitCode, type StepContext } from "@kerpetensh/harness-kit";
import { Backend } from "../../../capability/backend/Backend.ts";
import type { ReplayRunNeeds } from "../types/replay.ts";

@Service()
export class ReplayRunStep {
  @Inject(Backend)
  private readonly backend!: Backend;

  public async execute({ access, run, log }: ReplayRunNeeds, context: StepContext) {
    const read = await this.backend.run(access, run);

    if (!read.ok) {
      return context.end(
        context.command.fail(
          ExitCode.FAILED,
          `the backend at ${access.url} did not give the run ${run}, so nothing was written: ${read.reason}`,
        ),
      );
    }

    const { value: record } = read;

    if (record.run_id !== run) {
      return context.end(
        context.command.fail(
          ExitCode.FAILED,
          `the backend at ${access.url} gave the run ${record.run_id} for ${run}, so nothing was written`,
        ),
      );
    }

    log.info("run read", {
      run_id: record.run_id,
      platform: record.identity.platform.kind,
      mr: record.identity.mr,
      head: record.head_sha,
      findings: record.findings.length,
    });

    return { record };
  }
}
