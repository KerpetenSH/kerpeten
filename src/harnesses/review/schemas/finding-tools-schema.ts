import { z } from "zod";

export const listFindingsInput = z.strictObject({});

export const removeFindingInput = z.strictObject({ number: z.int().min(1) });
