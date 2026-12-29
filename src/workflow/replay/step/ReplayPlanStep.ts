import { Inject, Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { Names } from "../../../app/Names.ts";
import type { Instances } from "../../../app/types/app.ts";
import { GitDiff } from "../../../capability/git/GitDiff.ts";
import { changedPaths } from "../../../capability/git/git-utils.ts";
import { platformWords } from "../../../capability/platform/platform-utils.ts";
import { CommentableLines } from "../../../layer/comment/CommentableLines.ts";
import { CommentPlanner } from "../../../layer/comment/CommentPlanner.ts";
import { replayedFindings } from "../../../layer/replay/replay-utils.ts";
import type { CommentPublication } from "../../review/types/review-workflow.ts";
import type { ReplayPlanNeeds } from "../types/replay.ts";

/**
 * The run already held the comment limits, so none holds here. A finding in a file that changed after the reviewed
 * commit goes to the summary: its lines may be others now.
 */
@Service()
export class ReplayPlanStep {
  private static readonly NO_LIMIT = Number.MAX_SAFE_INTEGER;

  @Inject(Names.NOW)
  private readonly now!: Instances[Names.NOW];

  @Inject(CommentPlanner)
  private readonly planner!: CommentPlanner;

  @Use(GitDiff)
  private readonly diff!: GitDiff;

  public async execute(state: ReplayPlanNeeds) {
    const { record, mergeRequest, target, written, log } = state;

    if (written === undefined)
      throw new Error("a replay plans its comments before those of the merge request are read");

    const startedAt = this.now();
    const { head_sha: headSha, identity } = record;
    const { patch } = await this.diff.between(target.baseSha, mergeRequest.headSha);
    const later = await this.diff.between(headSha, mergeRequest.headSha);
    const incremental = record.review_scope === "incremental";
    const noun = platformWords(identity.platform.kind).noun;

    const basis: CommentPublication["basis"] = {
      headSha,
      reviewed: {
        fromSha: incremental ? this.given(record.reviewed_from_sha, "reviewed_from_sha") : record.base_sha,
        incremental,
      },
      ...(record.partial ? { partialReason: this.given(record.partial_reason, "partial_reason") } : {}),
      replay: {
        runId: record.run_id,
        finishedAt: record.finished_at,
        mergeRequest: `${identity.platform.kind} ${noun} ${identity.mr}`,
      },
    };

    const commentPlan = this.planner.plan({
      ...replayedFindings(record),
      ...basis,
      lines: new CommentableLines(patch, new Set(changedPaths(later.files))),
      written,
      maxInlineComments: ReplayPlanStep.NO_LIMIT,
      maxSummaryComments: ReplayPlanStep.NO_LIMIT,
    });

    log.info("comment plan", { ...commentPlan.counts });

    return { commentPlan, basis, startedAt };
  }

  private given(value: string | undefined, field: string): string {
    if (value === undefined) throw new Error(`the run record has no ${field}, which a record like it must have`);

    return value;
  }
}
