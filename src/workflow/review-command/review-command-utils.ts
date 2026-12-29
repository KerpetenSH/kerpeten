import { ExitCode, flow } from "@kerpetensh/harness-kit";
import type { KerpetenConfig } from "../../capability/config/types/config.ts";
import type { RemoteProject } from "../../capability/platform/RemoteProject.ts";
import type { TelemetryAttributes } from "../../capability/telemetry/types/telemetry.ts";
import { terminalLine } from "../../text/text-utils.ts";
import { ReviewTargetWorkflow } from "../review/ReviewTargetWorkflow.ts";
import { ReviewWorkflow } from "../review/ReviewWorkflow.ts";
import type { ReviewedMergeRequest, ReviewResult } from "../review/types/review-workflow.ts";
import { planFailureMessage } from "../workflow-utils.ts";
import { CentralSettingsStep } from "./step/CentralSettingsStep.ts";
import { ReviewConfigStep } from "./step/ReviewConfigStep.ts";
import { ReviewFlagStep } from "./step/ReviewFlagStep.ts";
import { ReviewOutcomeStep } from "./step/ReviewOutcomeStep.ts";
import { ReviewPrintStep } from "./step/ReviewPrintStep.ts";
import { ReviewSetupStep } from "./step/ReviewSetupStep.ts";
import { RunRecordStep } from "./step/RunRecordStep.ts";
import type { ReviewFlags, ReviewModels } from "./types/review-command.ts";

export function reviewCommandFlow() {
  return flow<ReviewFlags, number>()
    .step(ReviewFlagStep)
    .step(ReviewSetupStep)
    .step(ReviewTargetWorkflow)
    .step(CentralSettingsStep)
    .step(ReviewConfigStep)
    .step(ReviewWorkflow)
    .step(ReviewOutcomeStep)
    .step(ReviewPrintStep)
    .step(RunRecordStep)
    .finish((state) => ((state.unwritten?.length ?? 0) > 0 ? ExitCode.FAILED : ExitCode.OK));
}

export function planStopMessage(failure: Error): string {
  return `the review stopped and gave no result: ${terminalLine(planFailureMessage(failure))}`;
}

export function reviewMode(mr: number | undefined): "merge-request" | "local-branch" {
  return mr === undefined ? "local-branch" : "merge-request";
}

export function mergeRequestAttributes(
  mergeRequest: ReviewedMergeRequest,
  project: RemoteProject,
): TelemetryAttributes {
  return {
    "vcs.provider.name": mergeRequest.kind,
    "vcs.owner.name": project.names.slice(0, -1).join("/"),
    "vcs.repository.name": project.names.at(-1),
    "vcs.change.id": String(mergeRequest.number),
    "vcs.change.state": mergeRequest.state,
    "vcs.ref.head.revision": mergeRequest.headSha,
  };
}

export function configAttributes(config: KerpetenConfig, hash: string): TelemetryAttributes {
  const { reviewer, judge, guide = reviewer } = config.models;

  return {
    "kerpeten.config.hash": hash,
    "kerpeten.reviewer.provider": reviewer.provider,
    "kerpeten.reviewer.model": reviewer.model,
    "kerpeten.reviewer.effort": reviewer.effort,
    "kerpeten.reviewer.profile": reviewer.profile,
    "kerpeten.judge.provider": judge.provider,
    "kerpeten.judge.model": judge.model,
    "kerpeten.judge.effort": judge.effort,
    ...(config.guide.enabled
      ? {
          "kerpeten.guide.provider": guide.provider,
          "kerpeten.guide.model": guide.model,
          "kerpeten.guide.effort": guide.effort,
        }
      : {}),
  };
}

export function resultAttributes(state: ReviewResult & Pick<ReviewModels, "plan">): TelemetryAttributes {
  const { findings, notReviewed, parts, partialReason, promptVersion, scope, toolCalls, judgeToolCalls, usage } = state;

  return {
    "kerpeten.review.outcome": reviewOutcome(state),
    "kerpeten.review.scope": scope.kind,
    "kerpeten.review.partial_reason": partialReason,
    "kerpeten.review.findings": findings.length,
    "kerpeten.review.parts": parts.length,
    "kerpeten.review.files_not_reviewed": notReviewed.length,
    "kerpeten.reviewer.tool_calls": toolCalls,
    "kerpeten.judge.tool_calls": judgeToolCalls,
    "kerpeten.prompt.version": promptVersion,
    "vcs.ref.head.revision": state.headSha,
    "kerpeten.usage.input_tokens": usage.reduce((sum, entry) => sum + entry.input_tokens, 0),
    "kerpeten.usage.output_tokens": usage.reduce((sum, entry) => sum + entry.output_tokens, 0),
    "kerpeten.usage.cache_read_tokens": usage.reduce((sum, entry) => sum + (entry.cache_read_tokens ?? 0), 0),
    "kerpeten.usage.cache_write_tokens": usage.reduce((sum, entry) => sum + (entry.cache_write_tokens ?? 0), 0),
  };
}

function reviewOutcome({ failure, partial, plan, unwritten }: Parameters<typeof resultAttributes>[0]): string {
  if (failure !== undefined || plan?.adapter.failure !== undefined) return "failed";

  if (unwritten !== undefined && unwritten.length > 0) return "comments_not_written";

  return partial ? "partial" : "success";
}
