import { z } from "zod";

export const githubPullRequestEventSchema = z.object({ pull_request: z.object({ number: z.int().positive() }) });
