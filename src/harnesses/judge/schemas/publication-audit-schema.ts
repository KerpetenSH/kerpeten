import { z } from "zod";

export const publicationAudit = z.strictObject({
  hold: z.array(
    z.strictObject({
      id: z.number().int().positive(),
      reason: z.enum(["overlap", "unsupported", "incidental", "existing", "preference"]),
    }),
  ),
});
