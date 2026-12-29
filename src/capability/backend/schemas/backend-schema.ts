import { z } from "zod";
import type { ContextPackResponse, PendingClosingsResponse } from "../../../api/types/api.generated.ts";

const ORGANIZATION_TOKEN = /^kpt_[A-Za-z0-9_-]+$/;

const url = z
  .string("is missing")
  .max(2048)
  .regex(/^https?:\/\/[^\s/@?#]+(\/[^\s?#]*)?$/u, "must be an http or https address without credentials and query");

const token = z
  .string("is missing")
  .max(4096)
  .regex(ORGANIZATION_TOKEN, "must be a token of an organization, which starts with kpt_");

export const backendAccess = z.strictObject({ url, token });

export const problemBody = z.object({
  code: z.string().optional(),
  detail: z.string().optional(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

const remembered = z.object({
  fingerprint: z.string(),
  title: z.string(),
  file: z.string(),
  reason: z.string().exactOptional(),
}) satisfies z.ZodType<Omit<ContextPackResponse["known"][number], "marked_at" | "marked_by" | "source">>;

export const contextAnswer = z.object({ known: z.array(remembered), truncated: z.boolean() });

const posted = z.object({
  fingerprint: z.string(),
  comment_ref: z.string(),
  file: z.string(),
  start_line: z.int(),
  end_line: z.int(),
  head_sha: z.string(),
}) satisfies z.ZodType<Omit<PendingClosingsResponse["items"][number]["posted"][number], "action" | "title">>;

export const pendingAnswer = z.object({
  items: z.array(z.object({ identity: z.object({ mr: z.int().positive() }), posted: z.array(posted) })),
  next_cursor: z.string().optional(),
});
