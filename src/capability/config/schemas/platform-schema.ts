import { z } from "zod";

/**
 * The platforms a repository can name with `platform`. Without the key, the review tells the platform from the host
 * of the `origin` remote, which it can only for github.com and gitlab.com.
 */
export const platformSchema = z.enum(["github", "gitlab"]);
