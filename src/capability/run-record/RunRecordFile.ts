import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Inject } from "@asenajs/ioc";
import { Capability } from "@kerpetensh/harness-kit";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { userConfigDir } from "../../files/files-utils.ts";

@Capability({
  name: "run-record-file",
  description:
    "Writes the record of a review that wrote its comments to runs/<run id>.json under the user's config directory, readable by the owner only.",
})
export class RunRecordFile {
  private static readonly FOLDER = "runs";

  private static readonly DIR_MODE = 0o700;

  private static readonly FILE_MODE = 0o600;

  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  /** Gives the path of the file. */
  public write(runId: string, record: string): string {
    const dir = userConfigDir(this.env);

    if (dir === undefined) {
      throw new Error("cannot find the config directory: neither XDG_CONFIG_HOME nor HOME is an absolute path");
    }

    const folder = join(dir, RunRecordFile.FOLDER);
    const path = join(folder, `${runId}.json`);
    const temp = `${path}.tmp`;

    mkdirSync(folder, { recursive: true, mode: RunRecordFile.DIR_MODE });
    writeFileSync(temp, record, { mode: RunRecordFile.FILE_MODE, flag: "wx" });
    renameSync(temp, path);

    return path;
  }
}
