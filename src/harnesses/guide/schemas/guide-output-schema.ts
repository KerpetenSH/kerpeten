import { z } from "zod";

export const guideStage = z.strictObject({
  name: z.string().trim().min(1).max(200),
  status: z.enum(["new", "changed", "untouched"]),
});

export const guideStop = z.strictObject({
  title: z.string().trim().min(1).max(200),
  files: z.array(z.string().min(1).max(1000)).min(1).max(2000),
  check: z.string().trim().min(1).max(1000),
  depth: z.enum(["careful", "normal", "skim"]),
});

/** The guide as the model writes it; `GuideFiles` adds the check that every changed file is in exactly one stop. */
export const guideOutput = z.strictObject({
  summary: z.string().trim().min(1).max(2000),
  stages: z.array(guideStage).min(1).max(30),
  stops: z.array(guideStop).min(1).max(100),
});
