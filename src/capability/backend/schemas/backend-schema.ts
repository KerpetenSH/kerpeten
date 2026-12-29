import { z } from "zod";
import type {
  ContextPackResponse,
  PendingClosingsResponse,
  ReviewBundleResponse,
  RunRecord,
  SkillDetailResponse,
  SkillFileContentResponse,
} from "../../../api/types/api.generated.ts";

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

const storedRun = z.looseObject({
  run_id: z.string(),
  identity: z.looseObject({ platform: z.looseObject({ kind: z.enum(["github", "gitlab"]) }), mr: z.int().positive() }),
  base_sha: z.string(),
  head_sha: z.string(),
  review_scope: z.enum(["full", "incremental"]),
  finished_at: z.string(),
  partial: z.boolean(),
  findings: z.array(
    z.looseObject({
      fingerprint: z.string(),
      file: z.string(),
      start_line: z.int().positive(),
      end_line: z.int().positive(),
      category: z.string(),
      title: z.string(),
      body: z.string(),
      evidence: z.array(z.looseObject({ location: z.string() })),
      action: z.enum(["inline", "summary", "stored", "suppressed_known", "suppressed_duplicate"]),
    }),
  ),
});

/** Checks what a replay reads of the record; the backend checked the rest when it took it. */
export const runAnswer = z.custom<RunRecord>((value) => storedRun.safeParse(value).success, "a field is wrong");

const centralSkill = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  content_hash: z.string(),
  body_size: z.int().nonnegative(),
  files: z.array(z.object({ path: z.string(), size: z.int().nonnegative(), content_hash: z.string() })),
}) satisfies z.ZodType<Omit<ReviewBundleResponse["skills"][number], "scope_id" | "scope_type">>;

export const centralAnswer = z.object({
  config: z.record(z.string(), z.unknown()),
  enforcement_mode: z.enum(["backend_only", "allow_repo_override"]),
  locked_paths: z.array(z.string()),
  review_md: z.string().exactOptional(),
  skills: z
    .array(centralSkill)
    .refine(
      (skills) => new Set(skills.map(({ name }) => name)).size === skills.length,
      "two skills have the same name",
    ),
});

export const skillAnswer = z.object({ body: z.string(), content_hash: z.string() }) satisfies z.ZodType<
  Pick<SkillDetailResponse, "body" | "content_hash">
>;

export const skillFileAnswer = z.object({ content: z.string() }) satisfies z.ZodType<
  Pick<SkillFileContentResponse, "content">
>;
