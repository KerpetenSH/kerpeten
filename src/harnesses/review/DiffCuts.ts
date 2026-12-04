/** The pattern `unreadDiff` in `review-utils.ts` reads a hunk header with. */
export class DiffCuts {
  public static readonly HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
}
