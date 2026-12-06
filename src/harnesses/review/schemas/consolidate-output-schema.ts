import { z } from "zod";

const nonEmpty = z.string().refine((text) => text.trim() !== "", "the text is empty");

export const mergeGroup = z.strictObject({
  keep: z.int().min(1),
  merge: z.array(z.int().min(1)).min(1),
  title: nonEmpty,
  body: nonEmpty,
  fix: nonEmpty,
});

export const consolidateOutput = z.strictObject({
  groups: z.array(mergeGroup),
});
