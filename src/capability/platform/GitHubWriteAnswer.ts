import type { GitHubBlock } from "./types/github.ts";

/**
 * The constants of `githubWriteAnswer` in `platform-utils.ts`, which says what an answer of `gh api` to a write means.
 * It is the one place that tells the cases apart:
 *
 * - `written`: gh ended with 0 and printed what GitHub made, with its id.
 * - `invalid`: GitHub answered HTTP 422 and every entry of its `errors` names the place of a comment that it cannot
 *   find, so it wrote nothing. For a review of line comments that is the answer to a comment whose line is not in the
 *   diff as GitHub sees it, and the caller finds that comment by sending less. `PLACES` lists the entries that are
 *   known to say so: `Line could not be resolved` is what GitHub answers today, and its words for the other parts of
 *   a place are taken to follow the same form.
 * - `denied`: GitHub answered HTTP 403 or 404: the account may not do this, or what the write is for is not there.
 *   Nothing was written.
 * - `failed`: everything else. The message starts with `not written:` when GitHub wrote nothing for sure: it
 *   answered with a status from 400 to 499, which is a request it refused, or gh is not signed in. It starts with
 *   `it is not known whether GitHub wrote it:` in every other case: the call was stopped at its time or output limit,
 *   its answer cannot be read, GitHub answered with a server error, or gh ended with an error and named no status,
 *   as it does when the connection breaks, which can be after GitHub took the request.
 *
 * A 422 that names no place must not be taken for one: it is `failed` and never `invalid`, so nothing is sent again
 * on its account. `BLOCKS` lists the ones that are known, with what to do. GitHub's own text is kept in every reason
 * and message; it is outside data, so it is brought to one line without control characters and cut to `MAX_TEXT`
 * characters.
 */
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
