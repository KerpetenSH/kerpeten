import type { z } from "zod";
import type { RemoteProject } from "../RemoteProject.ts";
import type {
  githubIssueCommentSchema,
  githubPullRequestSchema,
  githubReviewCommentSchema,
  githubReviewSchema,
  githubWriteErrorSchema,
  githubWrittenCommentSchema,
  githubWrittenSchema,
} from "../schemas/github-schema.ts";
import type { FailedWrite } from "./platform.ts";

export type GitHubPullRequest = z.infer<typeof githubPullRequestSchema>;

export type GitHubReviewComment = z.infer<typeof githubReviewCommentSchema>;

export type GitHubReview = z.infer<typeof githubReviewSchema>;

export type GitHubIssueComment = z.infer<typeof githubIssueCommentSchema>;

export type GitHubWritten = z.infer<typeof githubWrittenSchema>;

export type GitHubWrittenComment = z.infer<typeof githubWrittenCommentSchema>;

export type GitHubWriteError = z.infer<typeof githubWriteErrorSchema>;

/**
 * `invalid` means GitHub refused the request with HTTP 422 because it cannot find the place of a comment, and wrote
 * nothing.
 */
export type GitHubWriteResult =
  | { readonly kind: "written"; readonly id: number }
  | { readonly kind: "invalid"; readonly reason: string }
  | { readonly kind: "denied"; readonly message: string }
  | FailedWrite;

/**
 * A known reason, other than the place of a comment, for which GitHub refuses a request as invalid, with what to do.
 */
export interface GitHubBlock {
  readonly answer: RegExp;
  readonly advice: string;
}

export interface GitHubReviewLine {
  readonly path: string;
  readonly line: number;
  readonly side: "RIGHT";
  readonly start_line?: number;
  readonly start_side?: "RIGHT";
  readonly body: string;
}

export interface GitHubReviewRequest {
  readonly commit_id: string;
  readonly event: "COMMENT";
  readonly comments: readonly GitHubReviewLine[];
}

export interface GitHubReviewTarget {
  readonly project: RemoteProject;
  readonly number: number;
  readonly headSha: string;
}
