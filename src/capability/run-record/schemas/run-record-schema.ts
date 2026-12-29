import { z } from "zod";

/** Enough to tell a run record from another JSON file; the backend checks the rest. */
export const runRecordSchema = z.object({
  run_id: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  identity: z.object({ mr: z.int().positive() }),
  head_sha: z.string(),
  findings: z.array(z.unknown()),
});
