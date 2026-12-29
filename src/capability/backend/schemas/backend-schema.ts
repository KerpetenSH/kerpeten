import { z } from "zod";

const VISIBLE = /^[\x21-\x7e]+$/;

const url = z
  .string("is missing")
  .max(2048)
  .regex(/^https?:\/\/[^\s/@?#]+(\/[^\s?#]*)?$/u, "must be an http or https address without credentials and query");

const token = z.string("is missing").max(4096).regex(VISIBLE, "must be the token alone, without spaces");

export const backendAccess = z.strictObject({ url, token });

export const problemBody = z.object({
  code: z.string().optional(),
  detail: z.string().optional(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});
