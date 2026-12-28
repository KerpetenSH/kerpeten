import { Inject, Service } from "@asenajs/ioc";
import { RunScope, UsageTally } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { Telemetry } from "../../../capability/telemetry/Telemetry.ts";
import { ContextWindows } from "../../../harnesses/ContextWindows.ts";
import { GuideHarness } from "../../../harnesses/guide/GuideHarness.ts";
import { placedGuide, publishedFindings } from "../../../harnesses/guide/guide-utils.ts";
import type { GuideRun } from "../../../harnesses/guide/types/guide.ts";
import { deadlines, usageEntry } from "../../../harnesses/harnesses-utils.ts";
import { RecordingLlm } from "../../../harnesses/judge/RecordingLlm.ts";
import { Prompts } from "../../../harnesses/Prompts.ts";
import { errorMessage, terminalLine } from "../../../text/text-utils.ts";
import { planFailureMessage } from "../../workflow-utils.ts";
import type { GuideStepNeeds, GuideStepResult } from "../types/review-workflow.ts";

/**
 * Writes the reading guide of a full review of a merge request that was reviewed in one part. Any other review calls
 * no guide model, and `guide` says why. A guide that is not done within the limits is no guide; the review stays.
 */
@Service()
export class GuideStep {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(GuideHarness)
  private readonly harness!: GuideHarness;

  @Inject(ContextWindows)
  private readonly windows!: ContextWindows;

  @Inject(Prompts)
  private readonly prompts!: Prompts;

  @Inject(Telemetry)
  private readonly telemetry!: Telemetry;

  public async execute(state: GuideStepNeeds): Promise<GuideStepResult> {
    const skipped = this.skipReason(state);

    if (skipped !== undefined) {
      state.log.info("guide skipped", { reason: skipped });

      return { guide: { kind: "skipped", reason: skipped } };
    }

    const { config, guideClient, review, change, reviewed, findings, log } = state;
    const [input] = review.inputs;

    if (input === undefined || guideClient === undefined)
      throw new Error("the guide step got no reviewer input or no guide model");

    const model = config.models.guide ?? config.models.reviewer;
    const contextWindow = await this.windows.of("guide", model, guideClient, log);
    const recorder = new RecordingLlm(guideClient);
    const start = this.now();

    log.info("guide started", { files: input.changedFiles.length, findings: findings.length });

    const promptVersion = this.prompts.current.guide;

    let run: GuideRun;

    try {
      run = await this.telemetry.span("review.guide", {}, () =>
        this.telemetry.agent({ name: "guide", model: guideClient.model, promptVersion }, (events) =>
          this.harness.guide(
            {
              change: input,
              findings: publishedFindings(findings),
              commentLanguage: config.comment_language,
              promptVersion,
            },
            {
              llm: recorder,
              limits: {
                ...(config.limits.max_tool_calls === undefined ? {} : { maxToolCalls: config.limits.max_tool_calls }),
                ...deadlines(start, config.limits.max_duration_minutes),
              },
              now: this.now,
              log,
              contextWindow,
              events,
            },
          ),
        ),
      );
    } catch (error) {
      RunScope.find()?.throwFailure();

      const usage = new UsageTally(recorder.started?.usage.calls ?? []).totals;
      const reason = this.planStop(state) ?? `the guide model failed: ${terminalLine(errorMessage(error))}`;

      log.warn("guide not written", { reason });

      return {
        guide: { kind: "skipped", reason },
        guideUsage: usageEntry("guide", guideClient.provider, guideClient.model, usage),
      };
    }

    log.info("guide ended", { written: run.output !== undefined, tool_calls: run.toolCalls, ms: this.now() - start });

    if (run.output === undefined) {
      const reason = this.planStop(state) ?? this.failure(run);

      log.warn("guide not written", { reason });

      return { guide: { kind: "skipped", reason }, guideUsage: run.usage };
    }

    const guide = placedGuide({
      output: run.output,
      headSha: change.headSha,
      findings,
      skippedFiles: reviewed.skippedFiles,
      notReviewed: review.notReviewed.map((file) => file.path),
    });

    return { guide: { kind: "guide", guide }, guideUsage: run.usage };
  }

  private skipReason(state: GuideStepNeeds): string | undefined {
    const { mergeRequest, reviewed, review, plan } = state;

    if (mergeRequest === undefined) return "a guide is written only for a merge request";

    if (reviewed.scope.kind === "incremental") {
      return `this review covers only the commits after ${reviewed.scope.fromSha}; a guide is written only by a review of the whole change, and the one on the merge request stays`;
    }

    if (plan?.adapter.failure !== undefined) return "the model provider stopped the review";

    if (!review.completed) return "the reviewer gave no result";

    if (review.inputs.length > 1) {
      return `the change was reviewed in ${review.inputs.length} parts; a guide is written only for a change reviewed in one part`;
    }

    return undefined;
  }

  /** The guide's own plan adapter stopped: the guide is not written, and the review before it stands. */
  private planStop(state: GuideStepNeeds): string | undefined {
    const failure = state.plan?.guideAdapter.failure;

    return failure === undefined ? undefined : `the model provider stopped the guide: ${planFailureMessage(failure)}`;
  }

  private failure(run: GuideRun): string {
    const why = run.refusal ?? run.error;

    const limit =
      run.partialReason === undefined ? "the guide model ended" : `the guide stopped (${run.partialReason})`;

    const base = `${limit} without a guide that holds every changed file in exactly one stop`;

    return why === undefined ? base : `${base}: ${terminalLine(why)}`;
  }
}
