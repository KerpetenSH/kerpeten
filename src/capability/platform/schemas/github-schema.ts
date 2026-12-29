import { z } from "zod";

const id = z.int().positive();

const sha = z.string().regex(/^[0-9a-f]{40}$/);

const line = z.int().positive().nullish();

const user = z.object({ login: z.string() }).nullish();

const side = z.enum(["LEFT", "RIGHT"]);

export const githubPullRequestSchema = z.object({
  html_url: z.string(),
  number: id,
  state: z.enum(["open", "closed"]),
  merged: z.boolean(),
  closed_at: z.iso.datetime({ offset: true }).nullish(),
  title: z.string(),
  body: z.string().nullable(),
  head: z.object({ sha }),
  base: z.object({ sha, ref: z.string(), repo: z.object({ id, full_name: z.string() }) }),
});

export const githubAccountSchema = z.object({ login: z.string().min(1) });

/**
 * `side` is the side of the last line and `start_side` the side of the first. A comment on a whole file has the
 * `subject_type` `file` and still names line 1.
 */
export const githubReviewCommentSchema = z.object({
  id,
  user,
  body: z.string(),
  path: z.string(),
  subject_type: z.string().nullish(),
  side,
  start_side: side.nullish(),
  line,
  start_line: line,
  original_line: line,
  original_start_line: line,
  commit_id: sha,
  original_commit_id: sha,
  in_reply_to_id: id.optional(),
  created_at: z.string(),
  reactions: z.object({ "-1": z.int().nonnegative() }).optional(),
});

export const githubReactionSchema = z.object({
  id,
  content: z.string(),
  created_at: z.string(),
  user,
});

export const githubReviewSchema = z.object({
  id,
  user,
  body: z.string().nullish(),
  state: z.string(),
  commit_id: sha.nullish(),
  submitted_at: z.string().optional(),
});

export const githubIssueCommentSchema = z.object({
  id,
  user,
  body: z.string(),
  created_at: z.string(),
});

export const githubWrittenSchema = z.object({ id });

export const githubWrittenCommentSchema = z.object({ id, body: z.string() });

export const githubWriteErrorSchema = z.object({
  message: z.string().optional(),
  errors: z.unknown().optional(),
  status: z.string().optional(),
});

export const githubRepositorySchema = z.object({ id, html_url: z.string() });

/** One page of the review threads; `fullDatabaseId` is the id the REST API gives the comment, as a text. */
export const githubThreadPageSchema = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: z.object({
        reviewThreads: z.object({
          nodes: z.array(
            z.object({
              isResolved: z.boolean(),
              comments: z.object({ nodes: z.array(z.object({ fullDatabaseId: z.string() })) }),
            }),
          ),
        }),
      }),
    }),
  }),
});
