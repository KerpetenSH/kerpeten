import { Capability } from "@kerpetensh/harness-kit";
import { CommentRef } from "./CommentRef.ts";
import { GitHubCli } from "./GitHubCli.ts";
import { LimitedOutput } from "./LimitedOutput.ts";
import { PlatformError } from "./PlatformError.ts";
import { githubWriteAnswer, parseCommentRef } from "./platform-utils.ts";
import type { RemoteProject } from "./RemoteProject.ts";
import { githubWrittenCommentSchema } from "./schemas/github-schema.ts";
import type {
  GitHubReviewRequest,
  GitHubReviewTarget,
  GitHubWriteResult,
  GitHubWrittenComment,
} from "./types/github.ts";
import type {
  FailedWrite,
  LineCommentOutcome,
  LineCommentWrite,
  PlatformLineComment,
  PlatformList,
  PlatformRead,
  PlatformWriter,
  SummaryWrite,
} from "./types/platform.ts";

/**
 * Writes the comments of a review to a GitHub pull request with `gh api`. Comment text goes only as JSON on standard
 * input, never as an argument, and the capability declares no permission, so no model tool can take it.
 */
@Capability({
  name: "github-comment-writer",
  description:
    "Writes the line comments of a review, as one review, and its one summary comment to a pull request on GitHub with gh api, in the repository the origin remote names, through typed methods that build their own requests and send the text on standard input; no tool can take it.",
  scope: "run",
})
export class GitHubCommentWriter extends GitHubCli implements PlatformWriter {
  private static readonly CREATE: readonly string[] = ["--method", "POST"];

  private static readonly UPDATE: readonly string[] = ["--method", "PATCH"];

  private static readonly FROM_STDIN: readonly string[] = ["--input", "-"];

  private static readonly SHA = /^[0-9a-f]{40}$/;

  private assertLineComment(comment: PlatformLineComment): void {
    const { file, startLine, endLine, body, marker } = comment;
    const lines = Number.isSafeInteger(startLine) && Number.isSafeInteger(endLine) && startLine >= 1;

    if (file === "" || !lines || startLine > endLine) {
      throw new RangeError(`not the place of a line comment: ${JSON.stringify(file)} ${startLine}-${endLine}`);
    }

    if (marker.trim() === "" || !body.trimEnd().endsWith(marker)) {
      throw new RangeError(`the text of the line comment on ${JSON.stringify(file)} does not end with its marker`);
    }
  }

  private reviewRequest(headSha: string, comments: readonly PlatformLineComment[]): GitHubReviewRequest {
    return {
      commit_id: headSha,
      event: "COMMENT",
      comments: comments.map((comment) => ({
        path: comment.file,
        line: comment.endLine,
        side: "RIGHT",
        ...(comment.startLine < comment.endLine ? { start_line: comment.startLine, start_side: "RIGHT" } : {}),
        body: comment.body,
      })),
    };
  }

  private summaryRef(existing: string): CommentRef {
    const ref = parseCommentRef(existing);

    if (ref.platform !== "github" || !ref.inConversation) {
      throw new RangeError(
        `the summary comment of a pull request is a comment of its conversation, which ${ref.text} is not`,
      );
    }

    return ref;
  }

  private matched(
    comments: readonly PlatformLineComment[],
    read: readonly GitHubWrittenComment[],
  ): (number | undefined)[] {
    const left = [...read];
    const found: (number | undefined)[] = comments.map(() => undefined);

    const take = (same: (comment: PlatformLineComment, candidate: GitHubWrittenComment) => boolean): void => {
      for (const [index, comment] of comments.entries()) {
        const at = found[index] === undefined ? left.findIndex((candidate) => same(comment, candidate)) : -1;

        if (at >= 0) found[index] = left.splice(at, 1)[0]?.id;
      }
    };

    take((comment, candidate) => candidate.body.trimEnd() === comment.body.trimEnd());
    take((comment, candidate) => candidate.body.trimEnd().endsWith(comment.marker));

    return found;
  }

  private unsent(error: unknown): FailedWrite {
    if (!(error instanceof PlatformError)) throw error;

    return { kind: "failed", message: `not written: ${error.message}` };
  }

  /** Always `undefined`: GitHub is asked nothing before a write. */
  public async blocked(): Promise<string | undefined> {
    return undefined;
  }

  public async writeLineComments(
    number: number,
    headSha: string,
    comments: readonly PlatformLineComment[],
  ): Promise<LineCommentWrite> {
    this.assertNumber(number);

    if (!GitHubCommentWriter.SHA.test(headSha)) {
      throw new RangeError(`a review is written at a commit of 40 hex characters, not ${JSON.stringify(headSha)}`);
    }

    for (const comment of comments) this.assertLineComment(comment);

    if (comments.length === 0) return { outcomes: [], problems: [] };

    let project: RemoteProject;

    try {
      project = await this.repository();
    } catch (error) {
      const failed = this.unsent(error);

      return { outcomes: comments.map(() => failed), problems: [] };
    }

    return this.review({ project, number, headSha }, comments);
  }

  public async writeSummary(number: number, body: string, existing?: string): Promise<SummaryWrite> {
    this.assertNumber(number);

    const ref = existing === undefined ? undefined : this.summaryRef(existing);
    let project: RemoteProject;

    try {
      project = await this.repository();
    } catch (error) {
      return this.unsent(error);
    }

    const answer =
      ref === undefined
        ? await this.send(project, number, GitHubCommentWriter.CREATE, `issues/${number}/comments`, { body })
        : await this.send(project, number, GitHubCommentWriter.UPDATE, `issues/comments/${ref.id}`, { body });

    if (answer.kind === "invalid") {
      return { kind: "failed", message: `not written: GitHub refused it as invalid: ${answer.reason}` };
    }

    if (answer.kind === "denied") {
      return ref === undefined
        ? { kind: "failed", message: answer.message }
        : { kind: "refused", reason: answer.message };
    }

    if (answer.kind === "failed") return answer;

    return {
      kind: "written",
      ref: new CommentRef("github", "issue_comment", answer.id).text,
      updated: ref !== undefined,
    };
  }

  private async review(
    target: GitHubReviewTarget,
    comments: readonly PlatformLineComment[],
  ): Promise<LineCommentWrite> {
    const { project, number, headSha } = target;
    const request = this.reviewRequest(headSha, comments);
    const answer = await this.send(project, number, GitHubCommentWriter.CREATE, `pulls/${number}/reviews`, request);

    if (answer.kind === "written") return this.readBack(target, answer.id, comments);

    if (answer.kind === "failed" || answer.kind === "denied") {
      const failed: FailedWrite = { kind: "failed", message: answer.message };

      return { outcomes: comments.map(() => failed), problems: [] };
    }

    if (comments.length === 1) return { outcomes: [{ kind: "refused", reason: answer.reason }], problems: [] };

    const half = Math.ceil(comments.length / 2);
    const first = await this.review(target, comments.slice(0, half));
    const second = await this.review(target, comments.slice(half));

    return {
      outcomes: [...first.outcomes, ...second.outcomes],
      problems: [...first.problems, ...second.problems],
    };
  }

  private async readBack(
    target: GitHubReviewTarget,
    review: number,
    comments: readonly PlatformLineComment[],
  ): Promise<LineCommentWrite> {
    const { project, number } = target;
    const path = `repos/${project.path}/pulls/${number}/reviews/${review}/comments`;
    let read: PlatformList<GitHubWrittenComment>;

    try {
      read = await this.list(project, path, number, githubWrittenCommentSchema);
    } catch (error) {
      if (!(error instanceof PlatformError)) throw error;

      read = { items: [], problems: [`${path}: ${error.message}`] };
    }

    const reviewRef = new CommentRef("github", "review", review).text;

    const found = this.matched(comments, read.items);
    const unknown = found.filter((id) => id === undefined).length;

    const outcomes = found.map(
      (id): LineCommentOutcome => ({
        kind: "written",
        ref: id === undefined ? reviewRef : new CommentRef("github", "review_comment", id).text,
      }),
    );

    if (unknown === 0) return { outcomes, problems: [] };

    const why = read.problems.length === 0 ? "the review does not list them" : read.problems.join("; ");

    return {
      outcomes,
      problems: [
        `${unknown} of the ${comments.length} line comments of review ${review} are written, but their ids could not be read back, so they carry the ref of the review, ${reviewRef}: ${why}`,
      ],
    };
  }

  private async send(
    project: RemoteProject,
    number: number,
    method: readonly string[],
    endpoint: string,
    body: object,
  ): Promise<GitHubWriteResult> {
    const limits = this.readLimits();
    const output = new LimitedOutput(limits.bytes);
    const path = `repos/${project.path}/${endpoint}`;
    const write = [...method, "--hostname", project.host, path, ...GitHubCommentWriter.FROM_STDIN];
    const input = new TextEncoder().encode(JSON.stringify(body));
    let read: PlatformRead;

    try {
      read = this.ended(await this.stream(write, (chunk) => output.take(chunk), limits.ms, input), output, limits);
    } catch (error) {
      return this.unsent(error);
    }

    return githubWriteAnswer(read, number, project);
  }
}
