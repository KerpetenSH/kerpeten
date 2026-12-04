import { closeSync, fsyncSync, openSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Capability, CapabilityBase } from "@kerpetensh/harness-kit";
import { exists } from "../../files/files-utils.ts";
import type { ErrnoLike } from "../../files/types/files.ts";
import { Permission } from "../Permission.ts";
import { ConfigLoader } from "./ConfigLoader.ts";

/**
 * Creates `.kerpeten.yml` for `kerpeten init` and never overwrites: an existing file or link at that path, even one
 * that points nowhere, is an error.
 */
@Capability({
  name: "config-file-writer",
  description:
    "Creates .kerpeten.yml in the repository root for kerpeten init; it never overwrites a file and never follows a link at that path.",
  permission: Permission.CONFIG_WRITE,
})
export class ConfigFileWriter extends CapabilityBase {
  private static readonly FILE_MODE = 0o644;

  public path(root: string): string {
    return join(root, ConfigLoader.CONFIG_FILE);
  }

  public existsMessage(path: string): string {
    return `${path} already exists; init does not change it. Edit it by hand, or remove it and run \`kerpeten init\` again`;
  }

  public taken(root: string): boolean {
    return exists(this.path(root));
  }

  /** Returns the path of the new file; a file that cannot be written whole is removed. */
  public create(root: string, text: string): string {
    const path = this.path(root);
    let fd: number;

    try {
      fd = openSync(path, "wx", ConfigFileWriter.FILE_MODE);
    } catch (error) {
      if ((error as ErrnoLike | null)?.code === "EEXIST") throw new Error(this.existsMessage(path));

      throw error;
    }

    try {
      writeFileSync(fd, text);

      fsyncSync(fd);
    } catch (error) {
      closeSync(fd);
      rmSync(path, { force: true });

      throw error;
    }

    closeSync(fd);

    return path;
  }
}
