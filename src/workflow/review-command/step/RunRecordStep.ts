import { Inject, Service } from "@asenajs/ioc";
import { type StepContext, Use } from "@kerpetensh/harness-kit";
import pkg from "../../../../package.json" with { type: "json" };
import type { RunRecord } from "../../../api/types/api.generated.ts";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { OriginProject } from "../../../capability/platform/OriginProject.ts";
import { Prompts } from "../../../harnesses/Prompts.ts";
import { errorMessage } from "../../../text/text-utils.ts";
import { RunRecordDelivery } from "../../run-record/RunRecordDelivery.ts";
import { runRecord } from "../../run-record/run-record-utils.ts";
import type { RunRecordNeeds } from "../../run-record/types/run-record.ts";

/**
 * Keeps the record of a review that was to write its comments and sends it to the backend. Nothing that goes wrong
 * here changes how the review ends: it is said on stderr.
 */
@Service()
export class RunRecordStep {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(Prompts)
  private readonly prompts!: Prompts;

  @Inject(RunRecordDelivery)
  private readonly delivery!: RunRecordDelivery;

  @Use(OriginProject)
  private readonly origin!: OriginProject;

  public async execute(state: RunRecordNeeds, context: StepContext) {
    if (state.dryRun || state.mergeRequest === undefined || state.parts.length === 0) return {};

    const runId = Bun.randomUUIDv7();
    let record: RunRecord;

    try {
      record = await this.record(state, runId);
    } catch (error) {
      context.command.report(`no run record: ${errorMessage(error)}`);

      return {};
    }

    await this.delivery.deliver(record, context, state.log);

    return {};
  }

  private async record(state: RunRecordNeeds, runId: string): Promise<RunRecord> {
    const { current } = this.prompts;
    const { path } = await this.origin.project();

    return runRecord(state, {
      runId,
      projectPath: path,
      startedAt: state.startedAt,
      finishedAt: this.now(),
      version: pkg.version,
      prompts: { judge: current.judge, guide: current.guide },
      config: state.config,
      configHash: state.configHash,
    });
  }
}
