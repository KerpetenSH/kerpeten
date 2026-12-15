import { Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { PlatformChoice } from "../../../capability/platform/PlatformChoice.ts";
import { PlatformError } from "../../../capability/platform/PlatformError.ts";
import { platformWords } from "../../../capability/platform/platform-utils.ts";
import type { PlatformComment, PlatformComments } from "../../../capability/platform/types/platform.ts";
import { ReviewInputError } from "../../../harnesses/review/ReviewInputError.ts";
import type { ReviewComment } from "../../../harnesses/review/types/review.ts";
import { readCommentMarker } from "../../../layer/comment/comment-utils.ts";
import type { WrittenComment } from "../../../layer/comment/types/comment.ts";
import { terminalLine } from "../../../text/text-utils.ts";
import { isOwnComment, mergeRequestReadError, reviewComments } from "../review-utils.ts";
import type { ReviewedMergeRequest, WrittenCommentNeeds } from "../types/review-workflow.ts";

@Service()
export class WrittenCommentStep {
  @Use(PlatformChoice)
  private readonly platforms!: PlatformChoice;

  private written(comments: readonly PlatformComment[]): WrittenComment[] {
    return comments.flatMap((comment) => {
      const marker = readCommentMarker(comment.body);

      return marker === undefined
        ? []
        : [{ kind: comment.kind, mark: marker.mark, ref: comment.ref, author: comment.author }];
    });
  }

  /** One read of the comments gives both the findings already written and the comments the reviewer is given. */
  public async execute(state: WrittenCommentNeeds) {
    const { mergeRequest, log } = state;
    const read = mergeRequest === undefined ? undefined : await this.read(mergeRequest);
    const written: readonly WrittenComment[] | undefined = read === undefined ? undefined : this.written(read);
    const comments: readonly ReviewComment[] | undefined = read === undefined ? undefined : reviewComments(read);

    if (mergeRequest !== undefined && !state.dryRun) await this.assertWritable(mergeRequest);

    if (written !== undefined) {
      log.info("merge request comments read", {
        kerpeten_line: written.filter((comment) => comment.kind === "line" && comment.mark.kind === "finding").length,
        kerpeten_summary: written.filter((comment) => comment.mark.kind === "summary").length,
      });
    }

    if (read !== undefined && comments !== undefined) {
      log.info("merge request comments for the reviewer", {
        kerpeten: comments.filter((comment) => comment.own).length,
        people: comments.filter((comment) => !comment.own).length,
        summaries_left_out: read.length - comments.length,
      });
    }

    return { written, comments };
  }

  private async assertWritable(mergeRequest: ReviewedMergeRequest): Promise<void> {
    const { number } = mergeRequest;
    let blocked: string | undefined;

    try {
      const writer = await this.platforms.writer();

      blocked = await writer.blocked(number, isOwnComment);
    } catch (error) {
      throw mergeRequestReadError(number, error);
    }

    if (blocked !== undefined) throw new ReviewInputError(`--mr ${number}: ${terminalLine(blocked)}`);
  }

  private async read(mergeRequest: ReviewedMergeRequest): Promise<readonly PlatformComment[]> {
    const { number, kind } = mergeRequest;
    let read: PlatformComments;

    try {
      const platform = await this.platforms.platform();

      read = await platform.comments(number);
    } catch (error) {
      throw mergeRequestReadError(number, error);
    }

    if (read.complete) return read.comments;

    const problems = read.problems.map((problem) => terminalLine(problem)).join("; ");

    throw new PlatformError(
      "failed",
      `--mr ${number}: the comments of the ${platformWords(kind).noun} could not all be read, so the review cannot tell which findings are already written: ${problems}`,
    );
  }
}
