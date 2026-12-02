/**
 * What the static check found: the keys (`path:Name`) of the classes it read, and one line for each static member of
 * those classes that is not a `static readonly` field.
 */
export interface StaticsReport {
  readonly checked: readonly string[];
  readonly statics: readonly string[];
}
