import type { GitHubBlock } from "./types/github.ts";

/** Constants for `githubWriteAnswer` in `platform-utils.ts`, which says what an answer of `gh api` to a write means. */
export class GitHubWriteAnswer {
  public static readonly MAX_TEXT = 500;

  public static readonly INVALID = 422;

  public static readonly FORBIDDEN = 403;

  public static readonly FIRST_REFUSED = 400;

  public static readonly LAST_REFUSED = 499;

  public static readonly STATUS = /\(HTTP ([0-9]{3})\)/;

  public static readonly PLACES: readonly RegExp[] = [
    /^(?:line|start line|path|side|start side|position) could not be resolved\.?$/i,
    /\bline must be part of the diff\b/i,
  ];

  public static readonly LIMITED = /rate limit|abuse/i;

  public static readonly BLOCKS: readonly GitHubBlock[] = [
    {
      answer: /pending review/i,
      advice:
        "your account has a review on this pull request that is not submitted yet, and GitHub takes no other review beside it: submit or delete that review on the page of the pull request and run again",
    },
  ];

  public static readonly MS_PER_SECOND = 1000;

  public static readonly AGAIN = "run again: what is already written is not written a second time";
}
