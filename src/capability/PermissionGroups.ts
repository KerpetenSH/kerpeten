import { PermissionGroupSet } from "@kerpetensh/harness-kit";
import { Permission } from "./Permission.ts";

export class PermissionGroups {
  public static readonly SET = new PermissionGroupSet({
    read: [Permission.REPO_READ, Permission.REPO_SEARCH, Permission.SKILLS_READ, Permission.MCP_SERVERS_READ],
  });
}
