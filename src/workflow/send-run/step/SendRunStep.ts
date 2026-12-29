import { Inject, Service } from "@asenajs/ioc";
import { ExitCode, type KitInstances, KitNames, type StepContext } from "@kerpetensh/harness-kit";
import { Backend } from "../../../capability/backend/Backend.ts";
import { BackendSettings } from "../../../capability/backend/BackendSettings.ts";
import { RunRecordFile } from "../../../capability/run-record/RunRecordFile.ts";
import type { SendRunInput } from "../types/send-run.ts";

@Service()
export class SendRunStep {
  @Inject(KitNames.IO)
  private readonly io!: KitInstances[KitNames.IO];

  @Inject(RunRecordFile)
  private readonly files!: RunRecordFile;

  @Inject(BackendSettings)
  private readonly settings!: BackendSettings;

  @Inject(Backend)
  private readonly backend!: Backend;

  public async execute({ file }: SendRunInput, context: StepContext) {
    const { command } = context;
    const record = this.files.read(file);

    if (!record.ok) return { code: command.fail(ExitCode.USAGE, record.error) };

    const settings = this.settings.read();

    if (settings.kind !== "set") {
      return {
        code: command.fail(ExitCode.USAGE, settings.kind === "none" ? BackendSettings.NOT_SET : settings.problem),
      };
    }

    const sent = await this.backend.sendRun(settings.access, record.text);

    if (!sent.ok) {
      return { code: command.fail(ExitCode.FAILED, `the run record ${record.runId} was not sent: ${sent.reason}`) };
    }

    this.io.out(`run record ${record.runId} ${sent.duplicate ? "was sent before" : "sent"}`);

    return { code: ExitCode.OK };
  }
}
