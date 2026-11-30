/**
 * The size grouping fills a group up to, in characters of the diff, as the reviewer's input limit is measured.
 *
 * The value is provisional: it is to be chosen by real review runs. It is a quarter of the reviewer's input limit
 * of 400,000 characters.
 */
export class ChangeGroupLimits {
  public static readonly BUDGET_CHARS = 100_000;
}
