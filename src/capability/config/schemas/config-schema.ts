import type { Effort, KeyProvider } from "@kerpetensh/harness-kit/ai-sdk";
import { z } from "zod";
import type { Model, ReviewerModel } from "../../../api/types/api.generated.ts";
import { RepoSkillSource } from "../../skills/RepoSkillSource.ts";
import { noControlCharacters, skillFolderFault } from "../config-utils.ts";
import { platformSchema } from "./platform-schema.ts";

const PROVIDERS = ["openrouter", "openai"] as const satisfies readonly (Model["provider"] & KeyProvider)[];

const EFFORTS = ["low", "medium", "high"] as const satisfies readonly (NonNullable<Model["effort"]> & Effort)[];

const CHATGPT_EFFORTS = [...EFFORTS, "xhigh", "max"] as const satisfies readonly (NonNullable<Model["effort"]> &
  Effort)[];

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

const skillFolder = z
  .string()
  .min(1)
  .max(512)
  .superRefine((text, context) => {
    const fault = skillFolderFault(text);

    if (fault !== undefined) context.addIssue({ code: "custom", message: fault });
  });

/** An empty list means that the repository gives no skills, and a folder that does not exist is no error. */
const skillsSchema = z
  .strictObject({
    paths: z
      .array(skillFolder)
      .max(10)
      .default(() => [".kerpeten/skills"]),
  })
  .prefault({});

const MCP_SERVER_NAME = /^[a-z][a-z0-9-]{0,31}$/;

const MCP_TOOL_NAME = /^[A-Za-z0-9_.-]{1,64}$/;

/** `BackendSkillSource.ORIGIN`, which cannot be imported here: it reaches this schema itself. */
const ORGANIZATION = "org";

const mcpServer = z.strictObject({
  name: z
    .string()
    .regex(
      MCP_SERVER_NAME,
      "must be a lowercase word of at most 32 letters, digits and hyphens that starts with a letter",
    )
    .refine(
      (name) => name !== RepoSkillSource.ORIGIN,
      `${RepoSkillSource.ORIGIN} is the origin of the repository's skills; give the server another name`,
    )
    .refine(
      (name) => name !== ORGANIZATION,
      `${ORGANIZATION} is the origin of the skills in the backend; give the server another name`,
    ),
  url: httpUrl,
  token_env: z
    .string()
    .max(128)
    .regex(/^[A-Z][A-Z0-9_]*_TOKEN$/, "must be an upper-case variable name that ends in _TOKEN")
    .refine((name) => !RESERVED_KEY_ENV.test(name), "must not name a CI, platform, runner or Kerpeten variable")
    .optional(),
  tools: z
    .array(z.string().regex(MCP_TOOL_NAME, "must be 1 to 64 letters, digits, _, - and ."))
    .max(16)
    .superRefine((tools, context) => {
      for (const [index, tool] of tools.entries()) {
        if (tools.indexOf(tool) !== index) {
          context.addIssue({ code: "custom", path: [index], message: `the tool ${tool} is named twice` });
        }
      }
    })
    .optional(),
});

/** At most 5 servers, each with a name of its own; an empty list connects to none. */
const mcpSchema = z
  .array(mcpServer)
  .max(5)
  .superRefine((servers, context) => {
    const seen = new Set<string>();

    for (const [index, server] of servers.entries()) {
      if (seen.has(server.name)) {
        context.addIssue({
          code: "custom",
          path: [index, "name"],
          message: `two servers are named ${server.name}; a name is unique`,
        });
      }

      seen.add(server.name);
    }
  })
  .default(() => []);

const modelId = z
  .string()
  .min(1)
  .max(200)
  .regex(/^\S+$/u)
  .refine((text) => noControlCharacters(text), CONTROL_MESSAGE);

/** The size of a model's context window in tokens, for a model whose provider does not say it or says it wrong. */
const contextWindow = z.int().min(16_000).max(10_000_000).optional();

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
  context_window: contextWindow,
  effort: z.enum(EFFORTS).optional(),
});

const ANTHROPIC_MAX_EFFORT_MODEL = /^claude-haiku-5-5(?:-\d{8})?$/;

const ANTHROPIC_MAX_EFFORT_ERROR = {
  path: ["effort"],
  message: "Anthropic xhigh and max effort are enabled only for claude-haiku-5-5",
};

const anthropicBase = keyModel.extend({
  provider: z.literal("anthropic"),
  effort: z.enum(CHATGPT_EFFORTS).optional(),
});

const anthropicModel = anthropicBase.refine(
  (value) => (value.effort !== "xhigh" && value.effort !== "max") || ANTHROPIC_MAX_EFFORT_MODEL.test(value.model),
  ANTHROPIC_MAX_EFFORT_ERROR,
);

const chatgptModel = z.strictObject({
  provider: z.literal("chatgpt"),
  model: modelId,
  context_window: contextWindow,
  effort: z.enum(CHATGPT_EFFORTS).optional(),
});

const REVIEWER_PROFILES = ["normal", "heavy"] as const satisfies readonly NonNullable<ReviewerModel["profile"]>[];

const reviewerProfile = z.enum(REVIEWER_PROFILES).optional();

const anthropicReviewerModel = anthropicBase
  .extend({ profile: reviewerProfile })
  .refine(
    (value) => (value.effort !== "xhigh" && value.effort !== "max") || ANTHROPIC_MAX_EFFORT_MODEL.test(value.model),
    ANTHROPIC_MAX_EFFORT_ERROR,
  );

const model = z.discriminatedUnion("provider", [keyModel, anthropicModel, chatgptModel]);

const reviewerModel = z.discriminatedUnion("provider", [
  keyModel.extend({ profile: reviewerProfile }),
  anthropicReviewerModel,
  chatgptModel.extend({ profile: reviewerProfile }),
]);

const retired = z
  .never({
    error:
      "this key is no longer read; scoring now has impact, trigger_penalty, hard_fix_penalty, convention and unverified_multiplier",
  })
  .optional();

const retiredTests = z
  .never({
    error: "this key is no longer read; test files are reviewed in the same parts as the code, so remove the key",
  })
  .optional();

const retiredBackend = z
  .never({
    error:
      "this key is no longer read; the address of the backend goes with its token into KERPETEN_BACKEND_URL and KERPETEN_BACKEND_TOKEN, or into backend.json under ~/.config/kerpeten, so remove the key",
  })
  .optional();

/** The impacts `security_vuln`, `data_loss` and `broken_core` never get the hard fix penalty. */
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
    trigger_penalty: z
      .strictObject({ unusual: points.default(20), extreme: points.default(50), unknown: points.default(5) })
      .prefault({}),
    origin_penalty: z.strictObject({ worsened: points.default(10), pre_existing: points.default(20) }).prefault({}),
    hard_fix_penalty: points.default(10),
    convention: points.default(45),
    unverified_multiplier: multiplier.default(0.5),
    priority: retired,
    nature: retired,
    fix_effort: retired,
    verdict: retired,
  })
  .prefault({});

export const thresholdsSchema = z
  .strictObject({ inline: points.default(60), summary: points.default(30) })
  .refine((thresholds) => thresholds.summary <= thresholds.inline, "summary must not be above inline")
  .prefault({});

export const scoringConfigSchema = z.strictObject({ scoring: scoringSchema, thresholds: thresholdsSchema });

/**
 * `max_reviewer_parallel` parts are reviewed at a time, each in a session of its own; with 1 one session reviews
 * them all. With `max_judge_parallel` 1 one judge session labels the findings, each from its start.
 */
export const reviewerLimitsSchema = z.strictObject({
  max_tool_calls: z.int().min(1).max(1000).optional(),
  max_duration_minutes: z.int().min(1).max(360).default(60),
  max_reviewer_parallel: z.int().min(1).max(16).default(4),
});

export const judgeLimitsSchema = z.strictObject({
  max_judge_tool_calls: z.int().min(1).max(1000).optional(),
  max_judge_parallel: z.int().min(1).max(16).default(1),
  max_judge_duration_minutes: z.int().min(1).max(360).default(60),
});

const EXTRA_REVIEW_NAME = /^[a-z][a-z0-9-]{0,31}$/;

const MAX_EXTRA_REVIEWS = 3;

const extraReview = z.strictObject({
  prompt: z
    .string()
    .max(20_000)
    .refine((text) => text.trim() !== "", "must not be blank; write what this review looks for"),
});

/** The reviews run in the order of the keys. */
const extraReviewsSchema = z
  .record(z.string(), extraReview)
  .superRefine((reviews, context) => {
    const names = Object.keys(reviews);

    if (names.length > MAX_EXTRA_REVIEWS) {
      context.addIssue({
        code: "custom",
        message: `at most ${MAX_EXTRA_REVIEWS} extra reviews can be set, not ${names.length}`,
      });
    }

    for (const name of names) {
      if (EXTRA_REVIEW_NAME.test(name)) continue;

      context.addIssue({
        code: "custom",
        path: [name],
        message:
          "the name of an extra review must be a lowercase word of at most 32 letters, digits and hyphens that starts with a letter",
      });
    }
  })
  .optional();

/** Without `models.guide` the guide is written by the reviewer's model. */
const guideSchema = z.strictObject({ enabled: z.boolean().default(false) }).prefault({});

export const configSchema = z.strictObject({
  models: z.strictObject({ reviewer: reviewerModel, judge: model, guide: model.optional() }),
  platform: platformSchema.optional(),
  backend: retiredBackend,
  scoring: scoringSchema,
  thresholds: thresholdsSchema,
  limits: z
    .strictObject({
      max_inline_comments: z.int().min(0).max(100).default(10),
      max_summary_comments: z.int().min(0).max(100).default(10),
      ...reviewerLimitsSchema.shape,
      ...judgeLimitsSchema.shape,
    })
    .prefault({}),
  ignore: globs,
  include: globs,
  tests: retiredTests,
  skills: skillsSchema,
  mcp: mcpSchema,
  guide: guideSchema,
  extra_reviews: extraReviewsSchema,
  comment_language: z
    .string()
    .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
    .default("en"),
  openrouter: z.strictObject({ zdr: z.boolean().default(true) }).prefault({}),
});
