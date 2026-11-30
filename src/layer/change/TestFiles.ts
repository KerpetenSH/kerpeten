/**
 * Which changed files are tests: a changed file that matches a built-in glob or a glob of the project's `tests` list
 * is reviewed in a test group, apart from the code. The project's globs add to the built-in ones and never replace
 * them. A glob is matched as the change filter matches its globs: against the path from the repository root, with
 * upper and lower case kept apart, and its two leading stars also match a file in the root.
 *
 * The built-in list holds only names that say for certain that a file is a test: the usual test folders, and the test
 * file names of the usual test runners. A `spec/` folder is not in it, because it holds API specifications as often
 * as tests, and neither is a `.spec.` name outside scripts, for the same reason.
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

  private readonly globs: readonly Bun.Glob[];

  /** The matcher of the built-in globs and the project's `tests` globs. */
  public constructor(tests: readonly string[]) {
    this.globs = [...TestFiles.PATTERNS, ...tests].map((glob) => new Bun.Glob(glob));
  }

  /** Whether `path`, from the repository root, is a test file. */
  public has(path: string): boolean {
    return this.globs.some((glob) => glob.match(path));
  }
}
