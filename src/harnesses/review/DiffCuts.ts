/** The pattern `unreadDiff` in `review-utils.ts` reads a hunk header with, to tell what a cut diff leaves out. */
export class DiffCuts {
  public static readonly HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
}
