/**
 * The built-in globs of test files: a changed file that matches one is reviewed in a test group, apart from the code.
 * The project's `tests` list adds to these and never replaces them. A glob is matched as the change filter matches
 * its globs: against the path from the repository root, with upper and lower case kept apart, and its two leading
 * stars also match a file in the root.
 *
 * The list holds only names that say for certain that a file is a test: the usual test folders, and the test file
 * names of the usual test runners. A `spec/` folder is not in it, because it holds API specifications as often as
 * tests, and neither is a `.spec.` name outside scripts, for the same reason.
 */
export class TestFiles {
  public static readonly PATTERNS: readonly string[] = [
    "**/test/**",
    "**/tests/**",
    "**/__tests__/**",
    "**/__mocks__/**",
    "**/testdata/**",
    "**/androidTest/**",
    "**/*.{test,spec}.{js,jsx,mjs,cjs,ts,tsx,mts,cts}",
    "**/*_test.{go,py,rb,exs,dart,cc,cpp}",
    "**/test_*.py",
    "**/conftest.py",
    "**/*_spec.rb",
    "**/*{Test,Tests}.{java,kt,scala,cs,swift,php}",
    "**/*Spec.{kt,scala,groovy}",
  ];
}
