import { Inject, Service } from "@asenajs/ioc";
import { type StepContext, Use } from "@kerpetensh/harness-kit";
import pkg from "../../../../package.json" with { type: "json" };
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { Backend } from "../../../capability/backend/Backend.ts";
import { BackendSettings } from "../../../capability/backend/BackendSettings.ts";
import { OriginProject } from "../../../capability/platform/OriginProject.ts";
import { RunRecordFile } from "../../../capability/run-record/RunRecordFile.ts";
import { Prompts } from "../../../harnesses/Prompts.ts";
import { errorMessage } from "../../../text/text-utils.ts";
import { isExtra, runRecord } from "../../run-record/run-record-utils.ts";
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

  @Inject(RunRecordFile)
  private readonly file!: RunRecordFile;

  @Inject(BackendSettings)
  private readonly settings!: BackendSettings;

  @Inject(Backend)
  private readonly backend!: Backend;

  @Use(OriginProject)
  private readonly origin!: OriginProject;

  public async execute(state: RunRecordNeeds, context: StepContext) {
    if (state.dryRun || state.mergeRequest === undefined || state.parts.length === 0) return {};

    const runId = Bun.randomUUIDv7();
    let record: string;

    try {
      record = await this.record(state, runId);
    } catch (error) {
      context.command.report(`no run record: ${errorMessage(error)}`);

      return {};
    }

    const extra = state.findings.filter(isExtra).length;

    if (extra > 0) state.log.warn("findings of extra reviews are not in the run record", { findings: extra });

    this.keep(state, context, runId, record);

    await this.send(state, context, runId, record);

    return {};
  }

  private async record(state: RunRecordNeeds, runId: string): Promise<string> {
    const { current } = this.prompts;
    const { path } = await this.origin.project();

    const record = runRecord(state, {
      runId,
      projectPath: path,
      startedAt: state.startedAt,
      finishedAt: this.now(),
      version: pkg.version,
      prompts: { judge: current.judge, guide: current.guide },
      config: state.config,
      configHash: state.configHash,
    });

    return `${JSON.stringify(record, null, 2)}\n`;
  }

  private keep(state: RunRecordNeeds, context: StepContext, runId: string, record: string): void {
    try {
      state.log.info("run record written", { run_id: runId, file: this.file.write(runId, record) });
    } catch (error) {
      context.command.report(`the run record was not written to a file: ${errorMessage(error)}`);
    }
  }

  private async send(state: RunRecordNeeds, context: StepContext, runId: string, record: string): Promise<void> {
    const settings = this.settings.read();

    if (settings.kind === "none") {
      state.log.info("run record not sent", { run_id: runId, reason: "no backend is set" });

      return;
    }

    if (settings.kind === "invalid") {
      context.command.report(`the run record was not sent to the backend: ${settings.problem}`);

      return;
    }

    const sent = await this.backend.sendRun(settings.access, record);

    if (!sent.ok) {
      context.command.report(`the run record ${runId} was not sent to the backend: ${sent.reason}`);

      return;
    }

    state.log.info("run record sent", { run_id: runId, backend: settings.access.url, duplicate: sent.duplicate });
  }
}
