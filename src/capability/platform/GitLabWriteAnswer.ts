/** Constants for the functions in `platform-utils.ts` that say what an answer of `glab api` to a write means. */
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
