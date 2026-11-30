import { describe, expect, test } from "bun:test";
import { TestFiles } from "../../../src/layer/change/TestFiles.ts";

const PATTERNS = [
  { pattern: "**/test/**", test: "test/command/review.test.ts", code: "src/testing.ts" },
  { pattern: "**/tests/**", test: "crates/core/tests/parse.rs", code: "crates/core/src/tests.rs" },
  { pattern: "**/__tests__/**", test: "src/__tests__/App.jsx", code: "src/App.jsx" },
  { pattern: "**/__mocks__/**", test: "src/__mocks__/fs.js", code: "src/mocks.js" },
  { pattern: "**/testdata/**", test: "pkg/parse/testdata/in.txt", code: "pkg/parse/data/in.txt" },
  { pattern: "**/androidTest/**", test: "app/src/androidTest/MainTest.kt", code: "app/src/main/Main.kt" },
  {
    pattern: "**/*.{test,spec}.{js,jsx,mjs,cjs,ts,tsx,mts,cts}",
    test: "src/user.spec.tsx",
    code: "api/openapi.spec.yaml",
  },
  { pattern: "**/*_test.{go,py,rb,exs,dart,cc,cpp}", test: "server/http_test.go", code: "server/http.go" },
  { pattern: "**/test_*.py", test: "pkg/test_models.py", code: "pkg/models.py" },
  { pattern: "**/conftest.py", test: "conftest.py", code: "config.py" },
  { pattern: "**/*_spec.rb", test: "spec/models/user_spec.rb", code: "app/models/user.rb" },
  {
    pattern: "**/*{Test,Tests}.{java,kt,scala,cs,swift,php}",
    test: "src/main/java/UserServiceTest.java",
    code: "src/main/java/Contest.java",
  },
  { pattern: "**/*Spec.{kt,scala,groovy}", test: "src/main/kotlin/UserSpec.kt", code: "src/main/kotlin/Spec.java" },
] as const;

const builtIn = new TestFiles([]);

describe("test files", () => {
  test("every built-in glob has a case here", () => {
    expect([...TestFiles.PATTERNS]).toEqual(PATTERNS.map(({ pattern }) => pattern));
  });

  test.each(PATTERNS)("$pattern takes $test and leaves $code", ({ pattern, test: path, code }) => {
    expect(new Bun.Glob(pattern).match(path)).toBe(true);
    expect(builtIn.has(path)).toBe(true);
    expect(builtIn.has(code)).toBe(false);
  });

  test("the usual test names of each language are tests", () => {
    const paths = [
      "a.test.ts",
      "web/src/a.test.mjs",
      "x_test.py",
      "lib/x_test.rb",
      "test/x_test.exs",
      "lib/x_test.dart",
      "src/x_test.cc",
      "UserTests.cs",
      "AppTests.swift",
      "tests/Feature/UserTest.php",
      "src/test/scala/UserSuite.scala",
      "src/test/groovy/UserSpec.groovy",
    ];

    expect(paths.filter((path) => !builtIn.has(path))).toEqual([]);
  });

  test("a spec folder, a fixtures folder and a name that only holds the word are code", () => {
    const paths = ["spec/openapi.yaml", "docs/spec/api.md", "fixtures/a.json", "src/testing/a.ts", "src/latest.ts"];

    expect(paths.filter((path) => builtIn.has(path))).toEqual([]);
  });

  test("the globs keep upper and lower case apart", () => {
    expect(builtIn.has("Test/a.ts")).toBe(false);
    expect(builtIn.has("src/usertest.java")).toBe(false);
  });

  test("a glob of the project adds to the built-in ones", () => {
    const testFiles = new TestFiles(["e2e/**"]);

    expect(testFiles.has("e2e/login.ts")).toBe(true);
    expect(testFiles.has("test/a.ts")).toBe(true);
    expect(testFiles.has("src/a.ts")).toBe(false);
  });
});
