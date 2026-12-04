import { z } from "zod";

const id = z.int().positive();

const sha = z.string().regex(/^[0-9a-f]{40}$/);

const line = z.int().positive().nullish();

const rangeEnd = z.object({ new_line: line, old_line: line });

/**
 * The fields of `GET /projects/:id/merge_requests/:iid` the review reads. `iid` is the number inside the project.
 * `sha` and `diff_refs` are null while the merge request has no diff. `diff_refs.start_sha` is the commit of the target
 * branch the diff of the merge request starts from, not the merge base, which is `base_sha`.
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
});

/**
 * The one field of `GET /user` the review reads: the name of the account the sign-in of glab stands for. A token of a
 * project or of a group stands for a bot user, which has a name too.
 */
export const gitlabAccountSchema = z.object({ username: z.string().min(1) });

/**
 * Where a note sits in the diff. A `text` position is on lines: `new_line` is the line after the change, `old_line`
 * the line before it; an added line has only the first, a removed line only the second, an unchanged line both.
 * `line_range` is there when the note is on more than one line. A `file` or `image` position names no line. GitLab
 * gives one of the two paths as null for some notes; a position that names no path at all cannot be read.
 */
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

/** A note of a discussion. A system note is a line GitLab wrote about an event, not a comment. */
export const gitlabNoteSchema = z.object({
  id,
  body: z.string(),
  author: z.object({ username: z.string() }).nullish(),
  created_at: z.string(),
  system: z.boolean(),
  position: gitlabPositionSchema.nullish(),
});

/** A discussion of a merge request: its notes in order, the first one starts the thread. */
export const gitlabDiscussionSchema = z.object({
  notes: z.array(gitlabNoteSchema),
});

/**
 * The three commits GitLab places a comment in the diff by, as `diff_refs` of a merge request gives them: the commit
 * the target branch was at, the commit the diff starts from and the last commit of the merge request.
 */
export const gitlabDiffRefsSchema = z.object({ base_sha: sha, start_sha: sha, head_sha: sha });

/**
 * The fields of `GET /projects/:id/merge_requests/:iid` a write of line comments reads. `diff_refs` is null for a
 * moment after the merge request was made, while GitLab has not made its diff yet.
 */
export const gitlabDiffTargetSchema = z.object({ iid: id, diff_refs: gitlabDiffRefsSchema.nullable() });

/**
 * One file of `GET /projects/:id/merge_requests/:iid/diffs`. `diff` is the hunks of the file, from the first `@@` on;
 * it is empty for a file that was only renamed. GitLab marks a file whose diff it does not show whole as `collapsed`
 * or `too_large`.
 */
export const gitlabDiffFileSchema = z.object({
  old_path: z.string(),
  new_path: z.string(),
  diff: z.string(),
  collapsed: z.boolean().nullish(),
  too_large: z.boolean().nullish(),
});

/**
 * A draft note of a merge request: a comment of one account that nobody else sees until it is published. `note` is
 * its text. `line_code` names its place in the diff; it is null for a draft without a place, which is also what GitLab
 * answers when it cannot find the place a draft was sent with.
 */
export const gitlabDraftSchema = z.object({ id, note: z.string(), line_code: z.string().nullable() });

/** What GitLab answers when it made or changed a note: the note. Its id is all the review reads. */
export const gitlabWrittenNoteSchema = z.object({ id });

/** A note as a write reads it back from the discussions: its id, its text and the account that wrote it. */
export const gitlabPublishedNoteSchema = z.object({
  id,
  body: z.string(),
  author: z.object({ username: z.string() }).nullish(),
});

/** A discussion as a write reads it back: its notes. */
export const gitlabPublishedDiscussionSchema = z.object({ notes: z.array(gitlabPublishedNoteSchema) });

/** The body GitLab sends with an error: `message` is a text, or an object that names what is wrong with which field. */
export const gitlabWriteErrorSchema = z.object({
  message: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
});
