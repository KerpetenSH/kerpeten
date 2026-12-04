/**
 * The permissions of the capabilities. A capability names the one a tool needs to take it, and a harness and a
 * permission group name the ones they grant.
 */
export enum Permission {
  REPO_READ = "repo:read",
  REPO_SEARCH = "repo:search",
  SKILLS_READ = "skills:read",
  CONFIG_WRITE = "config:write",
}
