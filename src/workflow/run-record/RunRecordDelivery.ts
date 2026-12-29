import { Inject, Service } from "@asenajs/ioc";
import type { StepContext } from "@kerpetensh/harness-kit";
import { Backend } from "../../capability/backend/Backend.ts";
import { BackendSettings } from "../../capability/backend/BackendSettings.ts";
import { RunRecordFile } from "../../capability/run-record/RunRecordFile.ts";
import type { Logger } from "../../log/Logger.ts";
import { errorMessage } from "../../text/text-utils.ts";
import type { DeliveredRecord } from "./types/run-record.ts";

/** Keeps a run record in its file and sends it to the backend. What goes wrong is said on stderr and thrown nowhere. */
@Service("kerpeten:run-record-delivery")
export class RunRecordDelivery {
  @Inject(RunRecordFile)
  private readonly file!: RunRecordFile;

  @Inject(BackendSettings)
  private readonly settings!: BackendSettings;

  @Inject(Backend)
  private readonly backend!: Backend;

  public async deliver(record: DeliveredRecord, context: StepContext, log: Logger): Promise<void> {
    const text = `${JSON.stringify(record, null, 2)}\n`;

    this.keep(record.run_id, text, context, log);

    await this.send(record.run_id, text, context, log);
  }

  private keep(runId: string, record: string, context: StepContext, log: Logger): void {
    try {
      log.info("run record written", { run_id: runId, file: this.file.write(runId, record) });
    } catch (error) {
      context.command.report(`the run record was not written to a file: ${errorMessage(error)}`);
    }
  }

  private async send(runId: string, record: string, context: StepContext, log: Logger): Promise<void> {
    const settings = this.settings.read();

    if (settings.kind === "none") {
      log.info("run record not sent", { run_id: runId, reason: "no backend is set" });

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

    log.info("run record sent", { run_id: runId, backend: settings.access.url, duplicate: sent.duplicate });
  }
}
