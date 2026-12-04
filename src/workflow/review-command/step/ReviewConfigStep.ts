import { Inject } from "@asenajs/ioc";
import { type After, ExitCode, FlowStep, FlowStepBase, Use } from "@kerpetensh/harness-kit";
import { ConfigLoader } from "../../../capability/config/ConfigLoader.ts";
import type { ConfigResult } from "../../../capability/config/types/config.ts";
import { Git } from "../../../capability/git/Git.ts";
import type { Logger } from "../../../log/Logger.ts";
import { utf8Text } from "../../../text/text-utils.ts";
import type { ConfigSource, ReviewTargetResult } from "../../review/types/review-workflow.ts";
import { ReviewSetup } from "../ReviewSetup.ts";
import type { ChosenConfig } from "../types/review-command.ts";
import type { ReviewSetupStep } from "./ReviewSetupStep.ts";

/**
 * Chooses the configuration of the review and builds its model clients, before any model is called. The
 * configuration is the `.kerpeten.yml` of the commit the change goes into, never the one of the change, so a change
 * cannot weaken its own review: it cannot ignore its files, drop the skills of that branch, raise the thresholds or
 * send a model key to another endpoint. When that commit has no such file, or one that cannot be used, the review
 * takes the file of the change, as the first change that adds the file needs, and a warning says why. When the change
 * holds other settings than that commit, a warning says that they are not in force; the output and the summary
 * comment say it too. A review with no usable file at all, and one whose model keys or sign-in fail, ends with 2.
 *
 * The log line of the start names the mode of the review: `merge-request` for a review of a merge request, named with
 * `--mr` or by the CI environment, `local-branch` for any other.
 */
@FlowStep({
  name: "review-config",
  description:
    "Reads the configuration from the commit the change goes into, or from the change when that commit has no usable one, warns when the change holds other settings, which are not in force, checks the model keys and builds both model clients; each problem the user can fix ends the review before any model call.",
})
export class ReviewConfigStep extends FlowStepBase {
  public static readonly LOCAL_BRANCH_MODE = "local-branch";

  public static readonly MERGE_REQUEST_MODE = "merge-request";

  @Inject(ConfigLoader)
  private readonly loader!: ConfigLoader;

  @Inject(ReviewSetup)
  private readonly setup!: ReviewSetup;

  @Use(Git)
  private readonly git!: Git;

  public async execute(state: After<typeof ReviewSetupStep> & ReviewTargetResult) {
    const { log } = state;
    const chosen = await this.chosen(state.changeConfig, state.target.targetSha);

    if (!chosen.ok) return this.stop(chosen.problems);

    const { config, hash, source } = chosen;

    this.logSource(log, source);

    const prepared = await this.setup.models(config);

    if (!prepared.ok) return this.stop(prepared.problems);

    const { reviewer, judge } = config.models;

    log.info("review started", {
      mode: state.mr === undefined ? ReviewConfigStep.LOCAL_BRANCH_MODE : ReviewConfigStep.MERGE_REQUEST_MODE,
      provider: reviewer.provider,
      model: reviewer.model,
      base_url: reviewer.provider === "chatgpt" ? undefined : reviewer.base_url,
      effort: reviewer.effort,
      config_hash: hash,
      config_from: source.from,
      judge_provider: judge.provider,
      judge_model: judge.model,
    });

    return { config, configHash: hash, configSource: source, ...prepared.models };
  }

  private stop(problems: readonly string[]) {
    for (const problem of problems) this.command.report(problem);

    return this.end(ExitCode.USAGE);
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
   * The configuration of the commit `targetSha`; each error is named by the file as git names it there,
   * `<commit>:<path>`. A file the commit does not have, or has in a form that cannot be used, is an error of the
   * result. A git that cannot read the commit, or a file its tree lists, throws: that is no missing file, and the
   * review must not take the file of the change for it.
   */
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
