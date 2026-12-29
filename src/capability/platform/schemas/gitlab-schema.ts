import { z } from "zod";

const id = z.int().positive();

const sha = z.string().regex(/^[0-9a-f]{40}$/);

const line = z.int().positive().nullish();

const rangeEnd = z.object({ new_line: line, old_line: line });

/**
 * `sha` and `diff_refs` are null while the merge request has no diff. `diff_refs.start_sha` is not the merge base,
 * which is `base_sha`.
 */
export const gitlabMergeRequestSchema = z.object({
  web_url: z.string(),
  iid: id,
  target_project_id: id,
  state: z.enum(["opened", "closed", "merged", "locked"]),
  title: z.string(),
  description: z.string().nullable(),
  sha: sha.nullable(),
  target_branch: z.string(),
  diff_refs: z.object({ start_sha: sha }).nullable(),
  merged_at: z.iso.datetime({ offset: true }).nullish(),
  closed_at: z.iso.datetime({ offset: true }).nullish(),
});

export const gitlabProjectSchema = z.object({ id, web_url: z.string() });

export const gitlabFileSchema = z.object({ content: z.base64() });

export const gitlabAccountSchema = z.object({ username: z.string().min(1) });

export const gitlabPositionSchema = z
  .object({
    position_type: z.enum(["text", "file", "image"]),
    new_path: z.string().nullish(),
    old_path: z.string().nullish(),
    new_line: line,
    old_line: line,
    head_sha: sha,
    line_range: z.object({ start: rangeEnd, end: rangeEnd }).nullish(),
  })
  .refine((position) => (position.new_path ?? position.old_path ?? undefined) !== undefined, "names no file");

export const gitlabNoteSchema = z.object({
  id,
  body: z.string(),
  author: z.object({ username: z.string() }).nullish(),
  created_at: z.string(),
  system: z.boolean(),
  resolved: z.boolean().nullish(),
  position: gitlabPositionSchema.nullish(),
});

export const gitlabAwardSchema = z.object({
  id,
  name: z.string(),
  created_at: z.string(),
  user: z.object({ username: z.string() }).nullish(),
});

export const gitlabDiscussionSchema = z.object({
  notes: z.array(gitlabNoteSchema),
});

export const gitlabDiffRefsSchema = z.object({ base_sha: sha, start_sha: sha, head_sha: sha });

export const gitlabDiffTargetSchema = z.object({ iid: id, diff_refs: gitlabDiffRefsSchema.nullable() });

export const gitlabDiffFileSchema = z.object({
  old_path: z.string(),
  new_path: z.string(),
  diff: z.string(),
  collapsed: z.boolean().nullish(),
  too_large: z.boolean().nullish(),
});

/**
 * `line_code` is null for a draft without a place, which is also how GitLab answers a draft whose place it cannot find.
 */
export const gitlabDraftSchema = z.object({ id, note: z.string(), line_code: z.string().nullable() });

export const gitlabWrittenNoteSchema = z.object({ id });

export const gitlabPublishedNoteSchema = z.object({
  id,
  body: z.string(),
  author: z.object({ username: z.string() }).nullish(),
});

export const gitlabPublishedDiscussionSchema = z.object({ notes: z.array(gitlabPublishedNoteSchema) });

export const gitlabWriteErrorSchema = z.object({
  message: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
});
