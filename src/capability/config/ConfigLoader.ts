import { Capability, CapabilityBase } from "@kerpetensh/harness-kit";
import { readText } from "../../files/files-utils.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { issueMessages } from "../../validation/validation-utils.ts";
import { configSchema } from "./schemas/config-schema.ts";
import type { ConfigResult, KerpetenConfig } from "./types/config.ts";

@Capability({
  name: "config-file",
  description: "Reads .kerpeten.yml, checks it against the schema, applies the defaults and hashes the result.",
})
export class ConfigLoader extends CapabilityBase {
  public static readonly CONFIG_FILE = ".kerpeten.yml";

  public static readonly MAX_CONFIG_BYTES = 1_048_576;

  /** The hosts a model's `base_url` may reach over plain `http`: a model server on this machine. */
  public static readonly LOOPBACK_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

  public parse(text: string): ConfigResult {
    let parsed: unknown;

    try {
      parsed = Bun.YAML.parse(text);
    } catch (error) {
      return { ok: false, errors: [`not valid YAML: ${errorMessage(error)}`] };
    }

    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return {
        ok: false,
        errors: ["/: the configuration must be a mapping with at least models.reviewer and models.judge"],
      };
    }

    let data: object;

    try {
      data = JSON.parse(JSON.stringify(parsed));
    } catch (error) {
      return { ok: false, errors: [`/: not plain data (${errorMessage(error)})`] };
    }

    const parsedConfig = configSchema.safeParse(data);

    if (!parsedConfig.success) {
      return this.refused(issueMessages(parsedConfig.error.issues, data), data);
    }

    const config = parsedConfig.data;
    const problems = this.semanticProblems(config);

    if (problems.length > 0) return this.refused(problems, data);

    return { ok: true, config, hash: this.hash(config) };
  }

  public load(path: string): ConfigResult {
    const file = readText(path, ConfigLoader.MAX_CONFIG_BYTES);

    if (!file.ok) {
      if (file.reason === "missing") {
        return { ok: false, errors: [`${path}: not found; models.reviewer and models.judge must be configured`] };
      }

      return { ok: false, errors: [file.error] };
    }

    const result = this.parse(file.text);

    return result.ok ? result : { ...result, errors: result.errors.map((error) => `${path}: ${error}`) };
  }

  /** The result of a file with `errors`, with the `platform` key of its `data` when the schema takes that key alone. */
  private refused(errors: readonly string[], data: object): ConfigResult {
    const platform = configSchema.shape.platform.safeParse("platform" in data ? data.platform : undefined);

    return platform.success && platform.data !== undefined
      ? { ok: false, errors, platform: platform.data }
      : { ok: false, errors };
  }

  public hash(config: KerpetenConfig): string {
    return new Bun.CryptoHasher("sha256").update(JSON.stringify(this.canonical(config))).digest("hex");
  }

  private urlProblems(path: string, value: string | undefined, protocols: readonly string[]): string[] {
    if (value === undefined) return [];

    let url: URL;

    try {
      url = new URL(value);
    } catch {
      return [`${path}: not a valid URL`];
    }

    if (!protocols.includes(url.protocol)) {
      return [`${path}: must be ${protocols.length === 1 ? "an https" : "an http or https"} URL`];
    }

    if (url.username !== "" || url.password !== "") return [`${path}: must not carry credentials`];

    return [];
  }

  private baseUrlProblems(path: string, value: string | undefined): string[] {
    const problems = this.urlProblems(path, value, ["https:", "http:"]);

    if (value === undefined || problems.length > 0) return problems;

    const url = new URL(value);

    if (url.protocol === "http:" && !ConfigLoader.LOOPBACK_HOSTS.includes(url.hostname)) {
      return [
        `${path}: must be an https URL; plain http is allowed only for ${ConfigLoader.LOOPBACK_HOSTS.join(", ")}`,
      ];
    }

    return [];
  }

  private semanticProblems(config: KerpetenConfig): string[] {
    const problems: string[] = [];

    for (const role of ["reviewer", "judge"] as const) {
      const model = config.models[role];

      if (model.provider !== "chatgpt") {
        problems.push(...this.baseUrlProblems(`/models/${role}/base_url`, model.base_url));
      }
    }

    problems.push(...this.urlProblems("/backend/url", config.backend?.url, ["https:", "http:"]));

    return problems;
  }

  private canonical(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => this.canonical(item));

    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, this.canonical((value as Record<string, unknown>)[key])]),
      );
    }

    return value;
  }
}
