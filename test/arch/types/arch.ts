/**
 * One class declaration that the static check read: its key (`path:Name`), whether a component decorator marks it,
 * the key of the class it extends when that class is declared in the checked files, why its base could not be
 * resolved to a class when it could not, and the static members it may not have.
 */
export interface ClassFacts {
  readonly key: string;
  readonly component: boolean;
  readonly base?: string;
  readonly problem?: string;
  readonly statics: readonly string[];
}

/**
 * What the static check found: the keys of the classes it covered, each a component or a class a component extends,
 * and one line for each static member of those classes that is not a `static readonly` field.
 */
export interface StaticsReport {
  readonly checked: readonly string[];
  readonly statics: readonly string[];
}
