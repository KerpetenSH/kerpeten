import type { z } from "zod";
import type {
  gitlabDiscussionSchema,
  gitlabMergeRequestSchema,
  gitlabNoteSchema,
  gitlabPositionSchema,
} from "../schemas/gitlab-schema.ts";
import type { PlatformComment } from "./platform.ts";

export type GitLabMergeRequest = z.infer<typeof gitlabMergeRequestSchema>;

export type GitLabDiscussion = z.infer<typeof gitlabDiscussionSchema>;

export type GitLabNote = z.infer<typeof gitlabNoteSchema>;

export type GitLabPosition = z.infer<typeof gitlabPositionSchema>;

/** Where a comment sits, in the fields of a platform comment. */
export type GitLabPlace = Pick<PlatformComment, "file" | "lines" | "side" | "commit">;

/**
 * A line of a file as the change of a merge request leaves it, as the diff shows it: `added` by the change, or
 * `unchanged`, with the number the line had in the file before the change.
 */
export type GitLabDiffLine = { readonly kind: "added" } | { readonly kind: "unchanged"; readonly oldLine: number };
