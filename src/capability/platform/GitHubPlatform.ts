import { Capability, Use } from "@kerpetensh/harness-kit";
import { RunKeys } from "../../app/RunKeys.ts";
import type { Logger } from "../../log/Logger.ts";
import { terminalLine } from "../../text/text-utils.ts";
import { CommentRef } from "./CommentRef.ts";
import { GitHubCli } from "./GitHubCli.ts";
import { PlatformError } from "./PlatformError.ts";
import { githubFailure, githubStopped, readThumbsDowns } from "./platform-utils.ts";
import type { RemoteProject } from "./RemoteProject.ts";
import {
  githubAccountSchema,
  githubIssueCommentSchema,
  githubPullRequestSchema,
  githubReactionSchema,
  githubReviewCommentSchema,
  githubReviewSchema,
} from "./schemas/github-schema.ts";
import type { GitHubIssueComment, GitHubPullRequest, GitHubReview, GitHubReviewComment } from "./types/github.ts";
import type {
  MergeRequest,
  Platform,
  PlatformComment,
  PlatformComments,
  PlatformList,
  PlatformReaction,
  PlatformSide,
  PlatformThumbsDowns,
} from "./types/platform.ts";

@Capability({
  name: "github-platform",
  description:
    "Reads a pull request and its comments from GitHub with gh api, from the repository the origin remote names, and the login of the account gh is signed in with, through typed methods that only read; no tool can take it.",
  scope: "run",
})
export class GitHubPlatform extends GitHubCli implements Platform {
  private static readonly SIDES: Readonly<Record<"LEFT" | "RIGHT", PlatformSide>> = { LEFT: "old", RIGHT: "new" };

  private static readonly WHOLE_FILE = "file";

  private static readonly ACCOUNT = "user";

  public static readonly ACTIONS_VARIABLE = "GITHUB_ACTIONS";

  public static readonly ACTIONS_ACCOUNT = "github-actions[bot]";

  private static readonly FORBIDDEN = "HTTP 403";

  private static readonly THUMBS_DOWN = "-1";

  @Use(RunKeys.LOG)
  private readonly log!: Logger;

  private unreadable(number: number, reason: string): PlatformError {
    return new PlatformError("failed", `the answer of gh for pull request ${number} cannot be read: ${reason}`);
  }

  private unreadableAccount(reason: string): PlatformError {
    return new PlatformError(
      "failed",
      `the answer of gh for the account it is signed in with cannot be read: ${reason}`,
    );
  }

  private host(pull: GitHubPullRequest): string {
    let url: URL;

    try {
      url = new URL(pull.html_url);
    } catch {
      throw this.unreadable(pull.number, "html_url is no URL");
    }

    if (url.host === "") throw this.unreadable(pull.number, "html_url has no host");

    return url.host.toLowerCase();
  }

  private lineComment(comment: GitHubReviewComment): PlatformComment {
    const current = comment.line ?? undefined;
    const end = current ?? comment.original_line ?? undefined;
    const first = current === undefined ? comment.original_start_line : comment.start_line;
    const onLines = comment.subject_type !== GitHubPlatform.WHOLE_FILE && end !== undefined;
    const oneSide = (comment.start_side ?? comment.side) === comment.side;

    return {
      id: String(comment.id),
      ref: new CommentRef("github", "review_comment", comment.id).text,
      kind: "line",
      author: comment.user?.login ?? null,
      body: comment.body,
      file: comment.path,
      lines: onLines ? { start: oneSide ? (first ?? end) : end, end } : null,
      side: onLines ? GitHubPlatform.SIDES[comment.side] : null,
      commit: current === undefined ? comment.original_commit_id : comment.commit_id,
      replyTo: comment.in_reply_to_id === undefined ? null : String(comment.in_reply_to_id),
      createdAt: comment.created_at,
      ...(comment.reactions === undefined ? {} : { thumbsDown: comment.reactions[GitHubPlatform.THUMBS_DOWN] }),
    };
  }

  private async reactions(
    project: RemoteProject,
    number: number,
    comment: PlatformComment,
  ): Promise<PlatformList<PlatformReaction> | undefined> {
    if (comment.thumbsDown === 0) return undefined;

    const list = await this.list(
      project,
      `repos/${project.path}/pulls/comments/${comment.id}/reactions?content=${GitHubPlatform.THUMBS_DOWN}`,
      number,
      githubReactionSchema,
    );

    return {
      items: list.items
        .filter((reaction) => reaction.content === GitHubPlatform.THUMBS_DOWN)
        .map((reaction) => ({ user: reaction.user?.login ?? null, createdAt: reaction.created_at })),
      problems: list.problems,
    };
  }

  private conversationComment(comment: GitHubIssueComment): PlatformComment {
    return {
      id: String(comment.id),
      ref: new CommentRef("github", "issue_comment", comment.id).text,
      kind: "general",
      author: comment.user?.login ?? null,
      body: comment.body,
      file: null,
      lines: null,
      side: null,
      commit: null,
      replyTo: null,
      createdAt: comment.created_at,
    };
  }

  private reviewBody(review: GitHubReview, body: string): PlatformComment {
    return {
      id: String(review.id),
      ref: new CommentRef("github", "review", review.id).text,
      kind: "general",
      author: review.user?.login ?? null,
      body,
      file: null,
      lines: null,
      side: null,
      commit: review.commit_id ?? null,
      replyTo: null,
      createdAt: review.submitted_at ?? null,
    };
  }

  /** A failed read, or an answer for another pull request or repository, throws a `PlatformError`. */
  public async mergeRequest(number: number): Promise<MergeRequest> {
    this.assertNumber(number);

    const project = await this.repository();
    const result = await this.get(project, [`repos/${project.path}/pulls/${number}`]);

    if (result.kind !== "exited") {
      throw new PlatformError("failed", `pull request ${number} was not read: ${githubStopped(result)}`);
    }

    if (result.exitCode !== 0) throw githubFailure(result, number, project);

    let answer: unknown;

    try {
      answer = JSON.parse(result.stdout.toString("utf8"));
    } catch {
      throw this.unreadable(number, "it is no JSON");
    }

    const parsed = githubPullRequestSchema.safeParse(answer);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];

      throw this.unreadable(number, `${issue?.path.join(".") ?? ""}: ${issue?.message ?? "not as expected"}`);
    }

    const pull = parsed.data;

    if (pull.number !== number) throw this.unreadable(number, `it is pull request ${pull.number}`);

    if (!project.is(pull.base.repo.full_name)) {
      throw new PlatformError(
        "failed",
        `gh answered with a pull request of ${JSON.stringify(terminalLine(pull.base.repo.full_name))}, not of ${project.path}, the repository of the origin remote; when the repository was renamed or moved, point the origin remote at its new address and run again`,
      );
    }

    return {
      kind: "github",
      host: this.host(pull),
      projectId: String(pull.base.repo.id),
      number: pull.number,
      title: pull.title,
      description: pull.body ?? "",
      state: pull.merged ? "merged" : pull.state,
      headSha: pull.head.sha,
      baseSha: pull.base.sha,
      baseRef: pull.base.ref,
      closedAt: pull.closed_at ?? null,
    };
  }

  /**
   * The login gh is signed in with. Inside GitHub Actions a read refused with HTTP 403 gives `github-actions[bot]` with
   * a warning; any other failure throws a `PlatformError`.
   */
  public async account(): Promise<string> {
    const project = await this.repository();
    const result = await this.get(project, [GitHubPlatform.ACCOUNT]);

    if (result.kind !== "exited") {
      throw new PlatformError("failed", `the account of gh was not read: ${githubStopped(result)}`);
    }

    if (result.exitCode !== 0) {
      const stderr = terminalLine(result.stderr);
      const said = `gh api failed (exit ${result.exitCode}): ${stderr === "" ? "it gave no error text" : stderr}`;

      if (stderr.includes(GitHubPlatform.FORBIDDEN) && this.env[GitHubPlatform.ACTIONS_VARIABLE] === "true") {
        this.log.warn(
          "the account of gh could not be read; the run is inside GitHub Actions, so the account of the workflow's token is taken",
          { account: GitHubPlatform.ACTIONS_ACCOUNT, error: said },
        );

        return GitHubPlatform.ACTIONS_ACCOUNT;
      }

      throw new PlatformError("failed", `the account gh is signed in to ${project.host} with was not read: ${said}`);
    }

    let answer: unknown;

    try {
      answer = JSON.parse(result.stdout.toString("utf8"));
    } catch {
      throw this.unreadableAccount("it is no JSON");
    }

    const parsed = githubAccountSchema.safeParse(answer);

    if (!parsed.success) {
      const issue = parsed.error.issues[0];

      throw this.unreadableAccount(`${issue?.path.join(".") ?? ""}: ${issue?.message ?? "not as expected"}`);
    }

    return parsed.data.login;
  }

  /**
   * The line comments, the review bodies and the conversation comments of pull request `number`. A list that cannot be
   * read whole makes the result incomplete; a failure that reads nothing throws a `PlatformError`.
   */
  public async comments(number: number): Promise<PlatformComments> {
    this.assertNumber(number);

    const project = await this.repository();
    const pull = `repos/${project.path}/pulls/${number}`;
    const onLines = await this.list(project, `${pull}/comments`, number, githubReviewCommentSchema);
    const reviews = await this.list(project, `${pull}/reviews`, number, githubReviewSchema);

    const conversation = await this.list(
      project,
      `repos/${project.path}/issues/${number}/comments`,
      number,
      githubIssueCommentSchema,
    );

    const problems = [...onLines.problems, ...reviews.problems, ...conversation.problems];

    return {
      comments: [
        ...onLines.items.map((comment) => this.lineComment(comment)),
        ...reviews.items.flatMap((review) => {
          const body = review.body ?? "";

          return body.trim() === "" ? [] : [this.reviewBody(review, body)];
        }),
        ...conversation.items.map((comment) => this.conversationComment(comment)),
      ],
      complete: problems.length === 0,
      problems,
    };
  }

  /**
   * The 👎 of line comments of pull request `number`. A comment whose list gave a count of 0 costs no request; a
   * comment that cannot be read is unread, never an error.
   */
  public async thumbsDowns(number: number, comments: readonly PlatformComment[]): Promise<PlatformThumbsDowns> {
    this.assertNumber(number);

    const project = await this.repository();

    return readThumbsDowns(comments, (comment) => this.reactions(project, number, comment));
  }
}
