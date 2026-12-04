/**
 * Which changed files are tests: the built-in globs and the globs of the project's `tests` list, which add to the
 * built-in ones.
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

  public constructor(tests: readonly string[]) {
    this.globs = [...TestFiles.PATTERNS, ...tests].map((glob) => new Bun.Glob(glob));
  }

  /** Whether `path`, relative to the repository root, is a test file. */
  public has(path: string): boolean {
    return this.globs.some((glob) => glob.match(path));
  }
}
