import { join } from "node:path";
import { Inject } from "@asenajs/ioc";
import { Capability } from "@kerpetensh/harness-kit";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { exists, readText, regularFile, userConfigDir } from "../../files/files-utils.ts";
import { accessFromFile, checkedAccess } from "./backend-utils.ts";
import type { BackendSettingsResult } from "./types/backend.ts";

/**
 * The address and the token always come from the same place, so an address from one place never gets the token of the
 * other.
 */
@Capability({
  name: "backend-settings",
  description:
    "Reads the address and the token of the Kerpeten backend from KERPETEN_BACKEND_URL and KERPETEN_BACKEND_TOKEN, or from backend.json under the user's config directory when neither is set.",
})
export class BackendSettings {
  public static readonly URL_ENV = "KERPETEN_BACKEND_URL";

  public static readonly TOKEN_ENV = "KERPETEN_BACKEND_TOKEN";

  public static readonly FILE = "backend.json";

  public static readonly NOT_SET =
    "no backend is set: set KERPETEN_BACKEND_URL and KERPETEN_BACKEND_TOKEN, or write both into backend.json under the config directory";

  private static readonly MAX_BYTES = 16_384;

  private static readonly OPEN_TO_OTHERS = 0o077;

  @Inject(Names.ENV)
  private readonly env!: Instances[Names.ENV];

  public read(): BackendSettingsResult {
    const url = this.env[BackendSettings.URL_ENV] ?? "";
    const token = this.env[BackendSettings.TOKEN_ENV] ?? "";

    if (url === "" && token === "") return this.fromFile();

    if (url === "" || token === "") {
      const [missing, given] =
        url === ""
          ? [BackendSettings.URL_ENV, BackendSettings.TOKEN_ENV]
          : [BackendSettings.TOKEN_ENV, BackendSettings.URL_ENV];

      return { kind: "invalid", problem: `${given} is set without ${missing}; set both or none` };
    }

    return checkedAccess({ url, token }, (key) =>
      key === "url" ? BackendSettings.URL_ENV : BackendSettings.TOKEN_ENV,
    );
  }

  private fromFile(): BackendSettingsResult {
    const dir = userConfigDir(this.env);

    if (dir === undefined) return { kind: "none" };

    const path = join(dir, BackendSettings.FILE);

    const file = readText(path, BackendSettings.MAX_BYTES);

    if (!file.ok) {
      const absent = file.reason === "missing" && !exists(path);

      return absent ? { kind: "none" } : { kind: "invalid", problem: file.error };
    }

    const mode = regularFile(path)?.mode;

    if (mode === undefined) return { kind: "invalid", problem: `${path}: cannot be read` };

    if ((mode & BackendSettings.OPEN_TO_OTHERS) !== 0) {
      return { kind: "invalid", problem: `${path} can be read by other users; run \`chmod 600 ${path}\`` };
    }

    return accessFromFile(file.text, path);
  }
}
