import { Inject, Service } from "@asenajs/ioc";
import { type After, ExitCode, type StepContext, Use } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { ConfigLoader } from "../../../capability/config/ConfigLoader.ts";
import type { ConfigResult } from "../../../capability/config/types/config.ts";
import { Git } from "../../../capability/git/Git.ts";
import { OriginProject } from "../../../capability/platform/OriginProject.ts";
import { Telemetry } from "../../../capability/telemetry/Telemetry.ts";
import type { Logger } from "../../../log/Logger.ts";
import { utf8Text } from "../../../text/text-utils.ts";
import type { ConfigSource, ReviewTargetResult } from "../../review/types/review-workflow.ts";
import { McpTrust } from "../McpTrust.ts";
import { ReviewSetup } from "../ReviewSetup.ts";
import { configAttributes, mergeRequestAttributes, reviewMode } from "../review-command-utils.ts";
import type { ChosenConfig } from "../types/review-command.ts";
import type { ReviewSetupStep } from "./ReviewSetupStep.ts";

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

  public async execute(state: After<typeof ReviewSetupStep> & ReviewTargetResult, context: StepContext) {
    const { log } = state;
    const { mergeRequest } = state.target;

    if (mergeRequest !== undefined) {
      this.telemetry.describe(mergeRequestAttributes(mergeRequest, await this.origin.project()));
    }

    const chosen = await this.chosen(state.changeConfig, state.target.targetSha);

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

  /** A git that cannot read the commit throws and is never taken for a missing file. */
  private async baseConfig(targetSha: string): Promise<ConfigResult> {
    const file = ConfigLoader.CONFIG_FILE;
    const path = `${targetSha}:${file}`;
    const entry = await this.git.treeEntry(targetSha, file);

    if (entry === undefined) return { ok: false, errors: [`${path}: not found`] };
    if (entry.kind !== "file") return { ok: false, errors: [`${path}: not a regular file`] };

    const blob = await this.git.readBlob(targetSha, file, ConfigLoader.MAX_CONFIG_BYTES);

    if (blob.kind === "missing") {
      throw new Error(
        `git lists ${path} but cannot read it; check the repository with \`git fsck\`, or fetch it again, and run again`,
      );
    }

    if (blob.kind === "too_large") {
      return { ok: false, errors: [`${path}: larger than ${ConfigLoader.MAX_CONFIG_BYTES} bytes`] };
    }

    const text = utf8Text(blob.bytes);

    if (text === undefined) return { ok: false, errors: [`${path}: not UTF-8`] };

    const parsed = this.loader.parse(text);

    return parsed.ok ? parsed : { ok: false, errors: parsed.errors.map((error) => `${path}: ${error}`) };
  }

  private logSource(log: Logger, source: ConfigSource): void {
    const file = ConfigLoader.CONFIG_FILE;

    if (source.from === "change") {
      log.warn("configuration taken from the change", { file, base: source.targetSha, reason: source.reason });
    } else if (source.changed) {
      log.warn("configuration of the change not in force", { file, base: source.targetSha });
    }
  }
}
