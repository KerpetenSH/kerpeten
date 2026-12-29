import { Inject, Service } from "@asenajs/ioc";
import { type After, ExitCode, type StepContext, Use } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { ConfigLoader } from "../../../capability/config/ConfigLoader.ts";
import type { ConfigResult } from "../../../capability/config/types/config.ts";
import { Git } from "../../../capability/git/Git.ts";
import { OriginProject } from "../../../capability/platform/OriginProject.ts";
import { Telemetry } from "../../../capability/telemetry/Telemetry.ts";
import { mergedSettings } from "../../../layer/settings/settings-utils.ts";
import type { Logger } from "../../../log/Logger.ts";
import { utf8Text } from "../../../text/text-utils.ts";
import type { Central, ConfigSource } from "../../review/types/review-workflow.ts";
import { McpTrust } from "../McpTrust.ts";
import { ReviewSetup } from "../ReviewSetup.ts";
import { configAttributes, mergeRequestAttributes, reviewMode } from "../review-command-utils.ts";
import type { BaseText, ChangeSettings, ChosenConfig, OverCentral } from "../types/review-command.ts";
import type { CentralSettingsStep } from "./CentralSettingsStep.ts";

@Service()
export class ReviewConfigStep {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(ConfigLoader)
  private readonly loader!: ConfigLoader;

  @Inject(ReviewSetup)
  private readonly setup!: ReviewSetup;

  @Inject(McpTrust)
  private readonly trust!: McpTrust;

  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

  @Use(OriginProject)
  private readonly origin!: OriginProject;

  @Use(Git)
  private readonly git!: Git;

  public async execute(state: After<typeof CentralSettingsStep>, context: StepContext) {
    const { log } = state;
    const { mergeRequest } = state.target;

    if (mergeRequest !== undefined) {
      this.telemetry.describe(mergeRequestAttributes(mergeRequest, await this.origin.project()));
    }

    const { targetSha } = state.target;

    const chosen =
      state.central === undefined
        ? await this.chosen(state.changeConfig, targetSha)
        : await this.merged(state.central, state, targetSha);

    if (!chosen.ok) return this.stop(chosen.problems, context);

    const { config, hash, source } = chosen;

    this.logSource(log, source);
    this.telemetry.describe(configAttributes(config, hash));

    const untrusted = this.trust.problems(config.mcp);

    if (untrusted.length > 0) return this.stop(untrusted, context);

    const prepared = await this.setup.models(config);

    if (!prepared.ok) return this.stop(prepared.problems, context);

    const { reviewer, judge } = config.models;

    log.info("review started", {
      mode: reviewMode(state.mr),
      provider: reviewer.provider,
      model: reviewer.model,
      base_url: reviewer.provider === "chatgpt" ? undefined : reviewer.base_url,
      effort: reviewer.effort,
      profile: reviewer.profile,
      config_hash: hash,
      config_from: source.from,
      organization: source.organization?.mode,
      judge_provider: judge.provider,
      judge_model: judge.model,
      judge_effort: judge.effort,
      ...(prepared.models.guideClient === undefined
        ? {}
        : { guide_provider: prepared.models.guideClient.provider, guide_model: prepared.models.guideClient.model }),
    });

    return { config, configHash: hash, configSource: source, startedAt: this.now(), ...prepared.models };
  }

  private stop(problems: readonly string[], context: StepContext) {
    for (const problem of problems) context.command.report(problem);

    return context.end(ExitCode.USAGE);
  }

  private async chosen(change: ConfigResult, targetSha: string): Promise<ChosenConfig> {
    const base = await this.baseConfig(targetSha);

    if (base.ok) {
      const changed = !change.ok || change.hash !== base.hash;

      return { ok: true, config: base.config, hash: base.hash, source: { from: "base", targetSha, changed } };
    }

    if (change.ok) {
      const source: ConfigSource = { from: "change", targetSha, changed: true, reason: base.errors.join("; ") };

      return { ok: true, config: change.config, hash: change.hash, source };
    }

    return {
      ok: false,
      problems: [...change.errors, ...base.errors].map((problem) => `invalid configuration: ${problem}`),
    };
  }

  /**
   * The settings of the organization with those of the repository over them. As without a backend, the file of the
   * change counts only when the base commit has none that can be used.
   */
  private async merged(central: Central, change: ChangeSettings, targetSha: string): Promise<ChosenConfig> {
    if (central.enforcement_mode === "backend_only") return this.organizationOnly(central, targetSha);

    const base = await this.baseText(targetSha);
    const missing = !base.ok && base.missing;
    const ofBase = base.ok || missing ? this.over(central, base.ok ? base.text : undefined) : undefined;
    const { changeText, changeConfig } = change;
    const ofChange = this.over(central, changeText);

    if (ofBase?.config.ok === true) {
      const { config, hash } = ofBase.config;
      const changed = !ofChange.config.ok || ofChange.config.hash !== hash;
      const from = missing ? "organization" : "base";

      return { ok: true, config, hash, source: { from, targetSha, changed, organization: ofBase.organization } };
    }

    const errors = this.errorsOf(ofBase?.config ?? base);
    const conflict = base.ok && this.loader.parse(base.text).ok;

    if (!conflict && changeText !== undefined && ofChange.config.ok) {
      const { config, hash } = ofChange.config;
      const reason = errors.join("; ");
      const { organization } = ofChange;

      return { ok: true, config, hash, source: { from: "change", targetSha, changed: true, reason, organization } };
    }

    const together = `invalid configuration, the settings of the organization with ${ConfigLoader.CONFIG_FILE}`;
    const unread = conflict || changeText !== undefined ? [] : this.errorsOf(changeConfig);
    const ofFile = conflict || changeText === undefined ? [] : this.errorsOf(ofChange.config);

    return {
      ok: false,
      problems: [
        ...unread.map((problem) => `invalid configuration: ${problem}`),
        ...ofFile.map((problem) => `${together} of the change: ${problem}`),
        ...errors.map((problem) => `${together} at ${targetSha}: ${problem}`),
      ],
    };
  }

  private organizationOnly({ config, enforcement_mode }: Central, targetSha: string): ChosenConfig {
    const checked = this.loader.checked(config);

    if (!checked.ok) {
      const reason = `the backend lets only the settings of the organization count (${enforcement_mode}); fix them there`;

      return { ok: false, problems: checked.errors.map((error) => `invalid configuration: ${error}; ${reason}`) };
    }

    const organization = { mode: enforcement_mode, ignored: [] };
    const source: ConfigSource = { from: "organization", targetSha, changed: false, organization };

    return { ok: true, config: checked.config, hash: checked.hash, source };
  }

  private errorsOf(result: ConfigResult | BaseText): readonly string[] {
    return result.ok ? [] : result.errors;
  }

  private over(central: Central, text: string | undefined): OverCentral {
    const { config, enforcement_mode: mode, locked_paths: locked } = central;
    const organization = { mode, ignored: [] };

    if (text === undefined) return { config: this.loader.checked(config), organization };

    const own = this.loader.data(text);

    if (!own.ok) return { config: own, organization };

    const { data, ignored } = mergedSettings({ config, locked }, own.data);

    return { config: this.loader.checked(data), organization: { mode, ignored } };
  }

  private async baseConfig(targetSha: string): Promise<ConfigResult> {
    const base = await this.baseText(targetSha);

    if (!base.ok) return base;

    const parsed = this.loader.parse(base.text);
    const path = `${targetSha}:${ConfigLoader.CONFIG_FILE}`;

    return parsed.ok ? parsed : { ok: false, errors: parsed.errors.map((error) => `${path}: ${error}`) };
  }

  /** A git that cannot read the commit throws and is never taken for a missing file. */
  private async baseText(targetSha: string): Promise<BaseText> {
    const file = ConfigLoader.CONFIG_FILE;
    const path = `${targetSha}:${file}`;
    const entry = await this.git.treeEntry(targetSha, file);

    if (entry === undefined) return { ok: false, missing: true, errors: [`${path}: not found`] };
    if (entry.kind !== "file") return { ok: false, missing: false, errors: [`${path}: not a regular file`] };

    const blob = await this.git.readBlob(targetSha, file, ConfigLoader.MAX_CONFIG_BYTES);

    if (blob.kind === "missing") {
      throw new Error(
        `git lists ${path} but cannot read it; check the repository with \`git fsck\`, or fetch it again, and run again`,
      );
    }

    if (blob.kind === "too_large") {
      return { ok: false, missing: false, errors: [`${path}: larger than ${ConfigLoader.MAX_CONFIG_BYTES} bytes`] };
    }

    const text = utf8Text(blob.bytes);

    return text === undefined ? { ok: false, missing: false, errors: [`${path}: not UTF-8`] } : { ok: true, text };
  }

  private logSource(log: Logger, source: ConfigSource): void {
    const file = ConfigLoader.CONFIG_FILE;
    const ignored = source.organization?.ignored ?? [];

    if (ignored.length > 0) {
      log.warn("settings locked by the organization", { file, ignored: ignored.join(", ") });
    }

    if (source.from === "change") {
      log.warn("configuration taken from the change", { file, base: source.targetSha, reason: source.reason });
    } else if (source.changed) {
      log.warn("configuration of the change not in force", { file, base: source.targetSha });
    }
  }
}
