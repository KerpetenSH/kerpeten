import { z } from "zod";

export const platformSchema = z.enum(["github", "gitlab"]);
