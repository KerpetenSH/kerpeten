import { statSync } from "node:fs";
import { join } from "node:path";
import { Inject } from "@asenajs/ioc";
import { Capability } from "@kerpetensh/harness-kit";
import { Names } from "../../app/Names.ts";
import type { Instances } from "../../app/types/app.ts";
import { exists, readJson, userConfigDir } from "../../files/files-utils.ts";
import { backendAccess } from "./schemas/backend-schema.ts";
import type { BackendSettingsResult } from "./types/backend.ts";

/**
 * The address and the token always come from the same place, so an address from one place never gets the token of the
 * other. A repository cannot set either.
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

    return this.checked({ url, token }, (key) => (key === "url" ? BackendSettings.URL_ENV : BackendSettings.TOKEN_ENV));
  }

  private fromFile(): BackendSettingsResult {
    const dir = userConfigDir(this.env);

    if (dir === undefined) return { kind: "none" };

    const path = join(dir, BackendSettings.FILE);

    if (!exists(path)) return { kind: "none" };

    const file = readJson(path, BackendSettings.MAX_BYTES);

    if (!file.ok) return { kind: "invalid", problem: file.error };

    if ((statSync(path).mode & BackendSettings.OPEN_TO_OTHERS) !== 0) {
      return { kind: "invalid", problem: `${path} can be read by other users; run \`chmod 600 ${path}\`` };
    }

    return this.checked(file.value, (key) => (key === "" ? path : `${path}: ${key}`));
  }

  private checked(value: unknown, name: (key: string) => string): BackendSettingsResult {
    const parsed = backendAccess.safeParse(value);

    if (parsed.success) return { kind: "set", access: parsed.data };

    const problem = parsed.error.issues.map((issue) => `${name(issue.path.join("."))} ${issue.message}`).join("; ");

    return { kind: "invalid", problem };
  }
}
