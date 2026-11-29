import type { z } from "zod";
import type { RemoteProject } from "../RemoteProject.ts";
import type {
  gitlabDiffFileSchema,
  gitlabDiffRefsSchema,
  gitlabDiscussionSchema,
  gitlabDraftSchema,
  gitlabMergeRequestSchema,
  gitlabNoteSchema,
  gitlabPositionSchema,
  gitlabPublishedDiscussionSchema,
  gitlabPublishedNoteSchema,
  gitlabWriteErrorSchema,
  gitlabWrittenNoteSchema,
} from "../schemas/gitlab-schema.ts";
import type { PlatformComment } from "./platform.ts";

export type GitLabMergeRequest = z.infer<typeof gitlabMergeRequestSchema>;

export type GitLabDiscussion = z.infer<typeof gitlabDiscussionSchema>;

export type GitLabNote = z.infer<typeof gitlabNoteSchema>;

export type GitLabPosition = z.infer<typeof gitlabPositionSchema>;

export type GitLabDiffRefs = z.infer<typeof gitlabDiffRefsSchema>;

export type GitLabDiffFile = z.infer<typeof gitlabDiffFileSchema>;

export type GitLabDraft = z.infer<typeof gitlabDraftSchema>;

export type GitLabWrittenNote = z.infer<typeof gitlabWrittenNoteSchema>;

export type GitLabPublishedNote = z.infer<typeof gitlabPublishedNoteSchema>;

export type GitLabPublishedDiscussion = z.infer<typeof gitlabPublishedDiscussionSchema>;

export type GitLabWriteError = z.infer<typeof gitlabWriteErrorSchema>;

/** Where a comment sits, in the fields of a platform comment. */
export type GitLabPlace = Pick<PlatformComment, "file" | "lines" | "side" | "commit">;

/**
 * A line of a file as the change of a merge request leaves it, as the diff shows it: `added` by the change, or
 * `unchanged`, with the number the line had in the file before the change.
 */
export type GitLabDiffLine = { readonly kind: "added" } | { readonly kind: "unchanged"; readonly oldLine: number };

/** The merge request a write is for: its project and its number inside the project. */
export interface GitLabWriteTarget {
  readonly project: RemoteProject;
  readonly number: number;
}

/**
 * A write of glab that GitLab did not make, or of which it is not known whether it did. `reason` says what happened,
 * with GitLab's own text in it:
 *
 * - `denied`: GitLab answered that the account may not do this (HTTP 403) or that what the write is for is not there
 *   (HTTP 404). Nothing was written.
 * - `rejected`: GitLab refused the request for another reason, or the request was never sent. Nothing was written.
 * - `unknown`: it is not known whether GitLab made the write.
 */
export interface GitLabUnwritten {
  readonly kind: "denied" | "rejected" | "unknown";
  readonly reason: string;
}

/**
 * How GitLab answered a write of glab: `written` when GitLab took it, with what it answered in `answer`, the note or
 * the draft it made, and nothing for a write that answers with nothing; else why it is not written.
 */
export type GitLabWriteResult<T> = { readonly kind: "written"; readonly answer: T } | GitLabUnwritten;

/**
 * How GitLab answered the write of a draft note with a place. Beside the answers of every write: `unplaced` says that
 * GitLab made the draft `draft` and could not find its place in the diff, so it is a draft without a place.
 */
export type GitLabDraftResult = GitLabWriteResult<GitLabDraft> | { readonly kind: "unplaced"; readonly draft: number };

/** One end of the lines of a draft note on more than one line: an added line by its new number, an unchanged line by both. */
export interface GitLabRangeEnd {
  readonly type?: "new";
  readonly old_line?: number;
  readonly new_line: number;
}

/**
 * Where a draft note is to sit in the diff, as GitLab takes it: the three commits of the diff, the two paths of the
 * file, and the last line of the comment, an added line by its new number alone and an unchanged line with its old
 * number too. `line_range` is there for a comment on more than one line.
 */
export interface GitLabDraftPosition {
  readonly base_sha: string;
  readonly start_sha: string;
  readonly head_sha: string;
  readonly position_type: "text";
  readonly old_path: string;
  readonly new_path: string;
  readonly old_line?: number;
  readonly new_line: number;
  readonly line_range?: { readonly start: GitLabRangeEnd; readonly end: GitLabRangeEnd };
}

/** The diff of a merge request a write of line comments is made in: its commits, and its files by their new paths. */
export interface GitLabDiff extends GitLabWriteTarget {
  readonly refs: GitLabDiffRefs;
  readonly files: ReadonlyMap<string, GitLabDiffFile>;
}

/**
 * A line comment on its way to GitLab: `refused` with the reason when it has no place in the diff, else `draft`, the
 * id of the draft note that was made for it.
 */
export type GitLabDrafted = { readonly refused: string } | { readonly draft: number };

/**
 * How far the drafts of a write of line comments got: what became of each comment, in the order of the comments, with
 * no entry for a comment that was not tried, and in `stopped` why the drafts ended early, when they did.
 */
export interface GitLabDrafting {
  readonly placed: readonly (GitLabDrafted | undefined)[];
  readonly stopped?: GitLabUnwritten;
}
