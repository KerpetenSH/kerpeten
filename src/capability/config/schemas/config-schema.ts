import type { Effort, KeyProvider } from "@kerpetensh/harness-kit/ai-sdk";
import { z } from "zod";
import type { Model } from "../../../api/types/api.generated.ts";
import { noControlCharacters, skillFolderFault } from "../config-utils.ts";
import { platformSchema } from "./platform-schema.ts";

const PROVIDERS = ["openrouter", "anthropic", "openai"] as const satisfies readonly (Model["provider"] & KeyProvider)[];

const EFFORTS = ["low", "medium", "high"] as const satisfies readonly (NonNullable<Model["effort"]> & Effort)[];

const CHATGPT_EFFORTS = [...EFFORTS, "xhigh", "max"] as const satisfies readonly Effort[];

const RESERVED_KEY_ENV = /^(CI_|GITHUB_|GITLAB_|GLAB_|GH_|KERPETEN_|ACTIONS_|RUNNER_)/;

const CONTROL_MESSAGE = "must not contain control characters";

const httpUrl = z
  .string()
  .max(2048)
  .regex(/^https?:\/\/[^\s/@?#]+(\/\S*)?$/u);

const HUNDREDTHS = 100;

const points = z
  .number()
  .min(0)
  .max(100)
  .multipleOf(0.01)
  .transform((value) => Math.round(value * HUNDREDTHS) / HUNDREDTHS);

const multiplier = z.number().min(0).max(1);

/**
 * A glob matched against the path of a changed file from the repository root, with case kept apart. A glob is never
 * negated; `include` brings a file back.
 */
const glob = z
  .string()
  .min(1)
  .max(512)
  .regex(/^(?!\/)(?!\.\/)(?!!)/u)
  .refine((text) => noControlCharacters(text), CONTROL_MESSAGE);

const globs = z
  .array(glob)
  .max(200)
  .default(() => []);

/**
 * A folder of `skills.paths`: one directory inside the repository, given from its root with its parts joined by `/`.
 */
const skillFolder = z
  .string()
  .min(1)
  .max(512)
  .superRefine((text, context) => {
    const fault = skillFolderFault(text);

    if (fault !== undefined) context.addIssue({ code: "custom", message: fault });
  });

/**
 * Left out, `paths` is `.kerpeten/skills`. An empty list means that the repository gives no skills, and a folder that
 * does not exist is no error.
 */
const skillsSchema = z
  .strictObject({
    paths: z
      .array(skillFolder)
      .max(10)
      .default(() => [".kerpeten/skills"]),
  })
  .prefault({});

const modelId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^\S+$/u)
  .refine((text) => noControlCharacters(text), CONTROL_MESSAGE);

const keyModel = z.strictObject({
  provider: z.enum(PROVIDERS),
  model: modelId,
  base_url: httpUrl.optional(),
  api_key_env: z
    .string()
    .max(128)
    .regex(/^[A-Z][A-Z0-9_]*_API_KEY$/)
    .refine((name) => !RESERVED_KEY_ENV.test(name), "must not name a CI, platform, runner or Kerpeten variable")
    .optional(),
  max_output_tokens: z.int().min(1).max(1_000_000).optional(),
  effort: z.enum(EFFORTS).optional(),
});

/**
 * A model used through the ChatGPT plan of the signed-in user. It takes no key, no endpoint and no output token limit.
 */
const chatgptModel = z.strictObject({
  provider: z.literal("chatgpt"),
  model: modelId,
  effort: z.enum(CHATGPT_EFFORTS).optional(),
});

const model = z.discriminatedUnion("provider", [keyModel, chatgptModel]);

/** A retired key of `scoring`. A file that sets one stops the load with this message. */
const retired = z
  .never({
    error:
      "this key is no longer read; scoring now has impact, trigger_penalty, hard_fix_penalty, convention and unverified_multiplier",
  })
  .optional();

/**
 * How the facts the judge marked become a score. The impacts `security_vuln`, `data_loss` and `broken_core` never get
 * the hard fix penalty.
 */
export const scoringSchema = z
  .strictObject({
    impact: z
      .strictObject({
        security_vuln: points.default(100),
        data_loss: points.default(100),
        broken_core: points.default(90),
        broken: points.default(75),
        security_hardening: points.default(45),
        degraded: points.default(45),
        cosmetic: points.default(15),
      })
      .prefault({}),
    trigger_penalty: z.strictObject({ unusual: points.default(20), unknown: points.default(5) }).prefault({}),
    hard_fix_penalty: points.default(10),
    convention: points.default(45),
    unverified_multiplier: multiplier.default(0.5),
    priority: retired,
    nature: retired,
    fix_effort: retired,
    verdict: retired,
  })
  .prefault({});

/**
 * A verified finding that scores `inline` or more becomes a comment on its line; one that scores `summary` or more goes
 * into the summary comment.
 */
export const thresholdsSchema = z
  .strictObject({ inline: points.default(60), summary: points.default(30) })
  .refine((thresholds) => thresholds.summary <= thresholds.inline, "summary must not be above inline")
  .prefault({});

export const scoringConfigSchema = z.strictObject({ scoring: scoringSchema, thresholds: thresholdsSchema });

/**
 * `max_tool_calls` holds for each reviewer session, and `max_duration_minutes` for the whole flow step, counted from
 * the start of the review.
 */
export const reviewerLimitsSchema = z.strictObject({
  max_tool_calls: z.int().min(1).max(1000).optional(),
  max_duration_minutes: z.int().min(1).max(360).default(60),
  max_reviewer_parallel: z.int().min(1).max(16).default(4),
});

export const judgeLimitsSchema = z.strictObject({
  max_judge_tool_calls: z.int().min(1).max(1000).optional(),
  max_judge_parallel: z.int().min(1).max(16).default(4),
  max_judge_duration_minutes: z.int().min(1).max(360).default(60),
});

export const configSchema = z.strictObject({
  models: z.strictObject({ reviewer: model, judge: model }),
  platform: platformSchema.optional(),
  backend: z.strictObject({ url: httpUrl.optional() }).optional(),
  scoring: scoringSchema,
  thresholds: thresholdsSchema,
  limits: z
    .strictObject({
      max_inline_comments: z.int().min(0).max(100).default(10),
      ...reviewerLimitsSchema.shape,
      ...judgeLimitsSchema.shape,
    })
    .prefault({}),
  ignore: globs,
  include: globs,
  tests: globs,
  skills: skillsSchema,
  comment_language: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
    .default("en"),
  openrouter: z.strictObject({ zdr: z.boolean().default(true) }).prefault({}),
});
