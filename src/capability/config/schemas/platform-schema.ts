import { z } from "zod";

/**
 * Without the key, the platform is told from the host of the `origin` remote, which works only for github.com and
 * gitlab.com.
 */
export const platformSchema = z.enum(["github", "gitlab"]);
