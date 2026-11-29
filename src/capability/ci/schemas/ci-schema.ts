import { z } from "zod";

/** The one field of the event file of a GitHub Actions job for a pull request that the review reads: the number of the pull request. */
export const githubPullRequestEventSchema = z.object({ pull_request: z.object({ number: z.int().positive() }) });
