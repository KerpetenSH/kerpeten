/**
 * The constants of the functions in `platform-utils.ts` that say what an answer of `glab api` to a write means:
 * `gitlabNoteAnswer`, `gitlabDraftAnswer` and `gitlabDoneAnswer`. They are the one place that tells the cases apart:
 *
 * - `written`: glab ended with 0 and, where GitLab answers with what it made, printed it with its id.
 * - `unplaced`, for a draft note only: GitLab made the draft and answered it with `line_code` null, which is its sign
 *   that it could not find the place the draft was sent with. GitLab answers such a draft like any other, without an
 *   error, so the sign is in the answer and in no status.
 * - `denied`: GitLab answered HTTP 403 or 404: the account may not do this, or what the write is for is not there.
 *   Nothing was written.
 * - `rejected`: GitLab wrote nothing for sure, for another reason: it answered with another status from 400 to 499,
 *   which is a request it refused, among them 401 for a sign-in it does not accept and 429 for too many requests.
 * - `unknown`: every other case. The call was stopped at its time or output limit, glab ended without an error and
 *   its answer does not hold what was expected, GitLab answered with a server error, or glab ended with an error and
 *   named no status, as it does when the connection breaks, which can be after GitLab took the request.
 *
 * `gitlabFailedWrite` makes the message of a failed write from the last three: it starts with `not written:` when GitLab wrote
 * nothing for sure, and with `it is not known whether GitLab wrote it:` when that is not known.
 *
 * glab prints the body of an error on stdout and one line on stderr that ends with `(HTTP <status>)`. For some server
 * errors it prints the bare status in both places and names no `HTTP`. So the status is taken from the `(HTTP ...)`
 * of the line first, then from a status that starts the message of the body, the body itself or the line.
 *
 * GitLab's own text is kept in every reason; it is outside data, so it is brought to one line without control
 * characters and cut to `MAX_TEXT` characters.
 */
export class GitLabWriteAnswer {
  public static readonly MAX_TEXT = 500;

  public static readonly FORBIDDEN = 403;

  public static readonly NOT_FOUND = 404;

  public static readonly TOO_MANY = 429;

  public static readonly FIRST_REFUSED = 400;

  public static readonly LAST_REFUSED = 499;

  public static readonly NAMED_STATUS = /\(HTTP ([0-9]{3})\)/;

  public static readonly LEADING_STATUS = /^(?:glab: )?([1-5][0-9]{2})(?![0-9])/;

  public static readonly MS_PER_SECOND = 1000;

  public static readonly AGAIN = "run again: what is already written is not written a second time";
}
