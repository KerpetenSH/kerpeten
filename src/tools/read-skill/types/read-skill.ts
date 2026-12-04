import type { z } from "zod";
import type { readSkillInput } from "../schemas/read-skill-schema.ts";

export type ReadSkillInput = z.infer<typeof readSkillInput>;
