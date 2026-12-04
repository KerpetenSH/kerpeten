import { Capability, CapabilityBase } from "@kerpetensh/harness-kit";
import { Permission } from "../Permission.ts";
import { RepoLimits } from "./RepoLimits.ts";

/**
 * The time limit of a repository search and its clock. It declares `repo:read` because a tool takes only capabilities
 * that declare a permission.
 */
@Capability({
  name: "search-timer",
  description: "Gives a search through the repository its time limit and the clock that measures it.",
  permission: Permission.REPO_READ,
})
export class SearchTimer extends CapabilityBase {
  public get timeoutMs(): number {
    return RepoLimits.SEARCH_TIMEOUT_MS;
  }

  /** The time in milliseconds, from an arbitrary start. */
  public now(): number {
    return performance.now();
  }
}
