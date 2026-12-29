import { Inject, Service } from "@asenajs/ioc";
import { type StepContext, Use } from "@kerpetensh/harness-kit";
import pkg from "../../../../package.json" with { type: "json" };
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { OriginProject } from "../../../capability/platform/OriginProject.ts";
import { CommentPublisher } from "../../review/CommentPublisher.ts";
import { summaryComments } from "../../review/review-utils.ts";
import { RunRecordDelivery } from "../../run-record/RunRecordDelivery.ts";
import { replayRecord } from "../../run-record/run-record-utils.ts";
import type { ReplayWriteNeeds } from "../types/replay.ts";

/** Writes the comments and sends the replay as a run of its own, so that `collect` finds its comments. */
@Service()
export class ReplayWriteStep {
  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(RunRecordDelivery)
  private readonly delivery!: RunRecordDelivery;

  @Use(OriginProject)
  private readonly origin!: OriginProject;

  @Use(CommentPublisher)
  private readonly publisher!: CommentPublisher;

  public async execute(state: ReplayWriteNeeds, context: StepContext) {
    const { dryRun, commentPlan, basis, mergeRequest, written = [], record, startedAt, log } = state;

    if (dryRun) return { write: undefined };

    const write = await this.publisher.publish({
      plan: commentPlan,
      basis,
      mergeRequest,
      commit: mergeRequest.headSha,
      summaries: summaryComments(written).map((comment) => comment.ref),
      guides: [],
      log,
    });

    const findings = write.plan?.findings ?? [];

    if (findings.some((finding) => "comment_ref" in finding && finding.comment_ref !== undefined)) {
      const { path } = await this.origin.project();

      const replayed = replayRecord(record, {
        runId: Bun.randomUUIDv7(),
        projectPath: path,
        startedAt,
        finishedAt: this.now(),
        version: pkg.version,
        mergeRequest,
        findings,
      });

      await this.delivery.deliver(replayed, context, log);
    }

    return { write };
  }
}
