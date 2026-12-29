import { Capability } from "@kerpetensh/harness-kit";
import { readText } from "../../files/files-utils.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { issueMessages } from "../../validation/validation-utils.ts";
import { configuredPlatform } from "./config-utils.ts";
import { configSchema } from "./schemas/config-schema.ts";
import type { ConfigData, ConfigResult, KerpetenConfig, LoadedConfig } from "./types/config.ts";

@Capability({
  name: "config-file",
  description: "Reads .kerpeten.yml, checks it against the schema, applies the defaults and hashes the result.",
})
export class ConfigLoader {
  public static readonly CONFIG_FILE = ".kerpeten.yml";

  public static readonly MAX_CONFIG_BYTES = 1_048_576;

  public static readonly LOOPBACK_HOSTS: readonly string[] = ["localhost", "127.0.0.1", "[::1]"];

  public parse(text: string): ConfigResult {
    const read = this.data(text);

    return read.ok ? this.checked(read.data) : read;
  }

  /** The settings in `text` as plain data, not yet checked against the schema. */
  public data(text: string): ConfigData {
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

    try {
      return { ok: true, data: JSON.parse(JSON.stringify(parsed)) };
    } catch (error) {
      return { ok: false, errors: [`/: not plain data (${errorMessage(error)})`] };
    }
  }

  /** Checks plain settings against the schema and applies the defaults. */
  public checked(data: object): ConfigResult {
    const parsedConfig = configSchema.safeParse(data);

    if (!parsedConfig.success) {
      return this.refused(issueMessages(parsedConfig.error.issues, data), data);
    }

    const config = parsedConfig.data;
    const problems = this.semanticProblems(config);

    if (problems.length > 0) return this.refused(problems, data);

    return { ok: true, config, hash: this.hash(config) };
  }

  public load(path: string): LoadedConfig {
    const file = readText(path, ConfigLoader.MAX_CONFIG_BYTES);

    if (!file.ok) {
      if (file.reason === "missing") {
        const error = `${path}: not found; models.reviewer and models.judge must be configured`;

        return { config: { ok: false, errors: [error] } };
      }

      return { config: { ok: false, errors: [file.error] } };
    }

    const { text } = file;
    const result = this.parse(text);

    if (result.ok) return { config: result, text };

    return { config: { ...result, errors: result.errors.map((error) => `${path}: ${error}`) }, text };
  }

  private refused(errors: readonly string[], data: object): ConfigResult {
    const platform = configuredPlatform(data);

    return platform === undefined ? { ok: false, errors } : { ok: false, errors, platform };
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

  private serverUrlProblems(path: string, value: string): string[] {
    const problems = this.baseUrlProblems(path, value);

    if (problems.length > 0) return problems;

    if (value.includes("?") || value.includes("#")) {
      return [`${path}: must have no query and no fragment; a secret goes in the variable token_env names`];
    }

    if (value.includes(",")) {
      return [
        `${path}: must have no comma; KERPETEN_TRUSTED_ENDPOINTS splits its entries on commas and whitespace, so such a url can never be trusted`,
      ];
    }

    return [];
  }

  private semanticProblems(config: KerpetenConfig): string[] {
    const problems: string[] = [];

    for (const role of ["reviewer", "judge", "guide"] as const) {
      const model = config.models[role];

      if (model !== undefined && model.provider !== "chatgpt") {
        problems.push(...this.baseUrlProblems(`/models/${role}/base_url`, model.base_url));
      }
    }

    for (const [index, server] of config.mcp.entries()) {
      problems.push(...this.serverUrlProblems(`/mcp/${index}/url`, server.url));
    }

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
