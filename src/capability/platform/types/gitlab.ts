import type { z } from "zod";
import type { RemoteProject } from "../RemoteProject.ts";
import type {
  gitlabAwardSchema,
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

export type GitLabAward = z.infer<typeof gitlabAwardSchema>;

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

export type GitLabPlace = Pick<PlatformComment, "file" | "lines" | "side" | "commit">;

export type GitLabDiffLine = { readonly kind: "added" } | { readonly kind: "unchanged"; readonly oldLine: number };

export interface GitLabWriteTarget {
  readonly project: RemoteProject;
  readonly number: number;
}

/** `denied` and `rejected` mean nothing was written; `unknown` means it is not known whether GitLab made the write. */
export interface GitLabUnwritten {
  readonly kind: "denied" | "rejected" | "unknown";
  readonly reason: string;
}

export type GitLabWriteResult<T> = { readonly kind: "written"; readonly answer: T } | GitLabUnwritten;

/** `unplaced` means GitLab made the draft `draft` but could not find its place in the diff. */
export type GitLabDraftResult = GitLabWriteResult<GitLabDraft> | { readonly kind: "unplaced"; readonly draft: number };

export interface GitLabRangeEnd {
  readonly type?: "new";
  readonly old_line?: number;
  readonly new_line: number;
}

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

export interface GitLabDiff extends GitLabWriteTarget {
  readonly refs: GitLabDiffRefs;
  readonly files: ReadonlyMap<string, GitLabDiffFile>;
}

export type GitLabDrafted = { readonly refused: string } | { readonly draft: number };

/** An `undefined` entry in `placed` is a comment that was not tried; `stopped` says why the drafts ended early. */
export interface GitLabDrafting {
  readonly placed: readonly (GitLabDrafted | undefined)[];
  readonly stopped?: GitLabUnwritten;
}
