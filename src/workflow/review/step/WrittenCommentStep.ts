import { Service } from "@asenajs/ioc";
import { Use } from "@kerpetensh/harness-kit";
import { PlatformChoice } from "../../../capability/platform/PlatformChoice.ts";
import { PlatformError } from "../../../capability/platform/PlatformError.ts";
import { platformWords } from "../../../capability/platform/platform-utils.ts";
import type {
  PlatformComment,
  PlatformComments,
  PlatformThumbsDowns,
} from "../../../capability/platform/types/platform.ts";
import { ReviewInputError } from "../../../harnesses/review/ReviewInputError.ts";
import type { ReviewComment } from "../../../harnesses/review/types/review.ts";
import { CommentWords } from "../../../layer/comment/CommentWords.ts";
import { readCommentMarker } from "../../../layer/comment/comment-utils.ts";
import type { WrittenComment } from "../../../layer/comment/types/comment.ts";
import type { Logger } from "../../../log/Logger.ts";
import { terminalLine } from "../../../text/text-utils.ts";
import { isOwnComment, mergeRequestReadError, reviewComments } from "../review-utils.ts";
import type {
  OwnLineComment,
  ReviewedMergeRequest,
  ThumbedComment,
  ThumbsDownRead,
  WrittenCommentNeeds,
} from "../types/review-workflow.ts";

@Service()
export class WrittenCommentStep {
  private static readonly TITLE = /^\*\*(.+)\*\*$/;

  private static readonly REPLY_SEPARATOR = " / ";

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

    const thumbsDowns =
      mergeRequest === undefined || read === undefined ? undefined : await this.thumbsDowns(mergeRequest, read, log);

    if (written !== undefined) {
      log.info("merge request comments read", {
        kerpeten_line: written.filter((comment) => comment.kind === "line" && comment.mark.kind === "finding").length,
        kerpeten_summary: written.filter((comment) => comment.mark.kind === "summary").length,
      });
    }

    if (read !== undefined && comments !== undefined) {
      const guides = read.filter((comment) => readCommentMarker(comment.body)?.mark.kind === "guide").length;

      log.info("merge request comments for the reviewer", {
        kerpeten: comments.filter((comment) => comment.own).length,
        people: comments.filter((comment) => !comment.own).length,
        summaries_left_out: read.length - comments.length - guides,
        ...(guides === 0 ? {} : { guides_left_out: guides }),
      });
    }

    return { written, comments, thumbsDowns };
  }

  private ownLineComments(comments: readonly PlatformComment[]): OwnLineComment[] {
    return comments.flatMap((comment) => {
      const mark = readCommentMarker(comment.body)?.mark;

      return comment.kind === "line" && mark?.kind === "finding" ? [{ comment, mark }] : [];
    });
  }

  /** A read of the 👎 that fails, whole or in part, is a warning: the comments it could not read stay unread. */
  private async thumbsDowns(
    mergeRequest: ReviewedMergeRequest,
    comments: readonly PlatformComment[],
    log: Logger,
  ): Promise<ThumbsDownRead> {
    const own = this.ownLineComments(comments);

    if (own.length === 0) return { thumbed: [], unread: 0 };

    let read: PlatformThumbsDowns;

    try {
      const platform = await this.platforms.platform();

      read = await platform.thumbsDowns(
        mergeRequest.number,
        own.map((item) => item.comment),
      );
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;

      read = { read: [], unread: own.map((item) => item.comment.id), problems: [error.message] };
    }

    const thumbed = read.read.flatMap((entry) => {
      const item = own.find((candidate) => candidate.comment.id === entry.id);

      return item === undefined || entry.reactions.length === 0 ? [] : [this.thumbed(item, entry.reactions, comments)];
    });

    log.info("thumbs-downs read", { kerpeten_line: own.length, with_thumbs_down: thumbed.length });

    for (const comment of thumbed) {
      log.info("line comment with a thumbs-down", {
        comment: comment.ref,
        by: comment.reactions.map((reaction) => reaction.user ?? "unknown").join(", "),
        at: comment.reactions.map((reaction) => reaction.createdAt ?? "unknown").join(", "),
        reason: comment.reason !== undefined,
      });
    }

    if (read.unread.length === 0) return { thumbed, unread: 0 };

    const problems = read.problems.map((problem) => terminalLine(problem)).join("; ");

    const problem = `the 👎 of ${read.unread.length} of ${own.length} Kerpeten line comments could not be read, so their findings count as already written: ${problems}`;

    log.warn("thumbs-downs not all read", { unread: read.unread.length, problems });

    return { thumbed, unread: read.unread.length, problem };
  }

  private thumbed(
    item: OwnLineComment,
    reactions: ThumbedComment["reactions"],
    comments: readonly PlatformComment[],
  ): ThumbedComment {
    const { comment, mark } = item;

    const replies = comments
      .filter((reply) => reply.replyTo === comment.id && readCommentMarker(reply.body) === undefined)
      .map((reply) => reply.body.trim())
      .filter((body) => body !== "");

    const title = comment.body
      .split("\n")
      .map((line) => WrittenCommentStep.TITLE.exec(line.trim())?.[1])
      .find((found) => found !== undefined);

    return {
      ref: comment.ref,
      file: mark.file,
      ...(mark.fingerprint === undefined ? {} : { fingerprint: mark.fingerprint }),
      title: title ?? CommentWords.ENGLISH.untitled,
      ...(replies.length === 0 ? {} : { reason: replies.join(WrittenCommentStep.REPLY_SEPARATOR) }),
      reactions,
    };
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
