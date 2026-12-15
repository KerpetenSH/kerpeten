import { describe, expect, test } from "bun:test";
import { GuideFiles } from "../../../src/harnesses/guide/GuideFiles.ts";
import { placedGuide, publishedFindings } from "../../../src/harnesses/guide/guide-utils.ts";
import type { GuideOutput } from "../../../src/harnesses/guide/types/guide.ts";
import type { JudgedFinding } from "../../../src/harnesses/review/types/review.ts";

const HEAD = "a".repeat(40);

const output: GuideOutput = {
  summary: "Adds a division helper and its route.",
  stages: [
    { name: "route", status: "new" },
    { name: "helper", status: "changed" },
  ],
  stops: [
    { title: "The route", files: ["src/route.ts", "src/route.test.ts"], check: "The input check.", depth: "careful" },
    { title: "The helper", files: ["src/a.ts", "src/dto.ts"], check: "The zero case.", depth: "normal" },
  ],
};

const changed = ["src/a.ts", "src/dto.ts", "src/route.test.ts", "src/route.ts"];

function judged(file: string, score: number, action: "inline" | "summary" | "stored"): JudgedFinding {
  return {
    file,
    start_line: 2,
    end_line: 3,
    category: "bug",
    fingerprint: "f".repeat(64),
    title: `Finding in ${file}`,
    body: "b",
    fix: "f",
    evidence: [],
    verdict: "verified",
    impact: "broken",
    trigger: "normal",
    fix_effort: "easy",
    origin: "introduced",
    rationale: "r",
    priority: "P1",
    score,
    action,
  };
}

describe("guide entry", () => {
  test("takes a guide that holds every changed file in exactly one stop", () => {
    expect(new GuideFiles(changed).entry.safeParse(output).success).toBe(true);
  });

  test("refuses a guide that leaves a changed file out, names one twice or names a file that did not change, and names each", () => {
    const wrong: GuideOutput = {
      ...output,
      stops: [
        { ...(output.stops[0] as GuideOutput["stops"][number]), files: ["src/route.ts", "src/a.ts", "README.md"] },
        { ...(output.stops[1] as GuideOutput["stops"][number]), files: ["src/a.ts", "src/dto.ts"] },
      ],
    };

    const files = new GuideFiles(changed);
    const parsed = files.entry.safeParse(wrong);

    expect(parsed.success).toBe(false);

    const messages = parsed.error?.issues.map((issue) => issue.message) ?? [];

    expect(messages).toEqual([
      "changed files in no stop: src/route.test.ts",
      "files in more than one stop: src/a.ts",
      "files that are not changed files of the change: README.md",
    ]);

    expect(files.faults).toBe(messages.join("; "));
    expect(files.entry.safeParse(output).success).toBe(true);
    expect(files.faults).toBeUndefined();
  });

  test("refuses a guide that names one file twice even when every changed file is in it and none is unknown", () => {
    const twice: GuideOutput = {
      ...output,
      stops: [
        {
          ...(output.stops[0] as GuideOutput["stops"][number]),
          files: ["src/route.ts", "src/route.test.ts", "src/a.ts"],
        },
        { ...(output.stops[1] as GuideOutput["stops"][number]), files: ["src/a.ts", "src/dto.ts"] },
      ],
    };

    const files = new GuideFiles(changed);
    const parsed = files.entry.safeParse(twice);

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message)).toEqual(["files in more than one stop: src/a.ts"]);
    expect(files.faults).toBe("files in more than one stop: src/a.ts");
  });

  test("names at most 50 files of a kind and says how many more there are", () => {
    const many = Array.from({ length: 53 }, (_, index) => `src/f${index}.ts`);
    const parsed = new GuideFiles([...changed, ...many]).entry.safeParse(output);
    const [message] = parsed.error?.issues.map((issue) => issue.message) ?? [];

    expect(message).toStartWith("changed files in no stop: src/f0.ts, ");
    expect(message).toEndWith("src/f49.ts and 3 more");
  });
});

describe("placed guide", () => {
  test("puts each published finding under the stop of its file, the highest score first, and lists the rest apart", () => {
    const findings = [
      judged("src/a.ts", 50, "summary"),
      judged("src/dto.ts", 80, "inline"),
      judged("src/route.ts", 10, "stored"),
      judged("src/other.ts", 70, "inline"),
      { ...judged("src/a.ts", 0, "stored"), judge_error: "harness_error: x" } as unknown as JudgedFinding,
    ];

    const guide = placedGuide({
      output,
      headSha: HEAD,
      findings,
      skippedFiles: [{ path: "bun.lock", rule: "lockfile" }],
      notReviewed: ["src/route.ts"],
    });

    expect(guide.headSha).toBe(HEAD);
    expect(guide.summary).toBe(output.summary);
    expect(guide.stages).toEqual(output.stages);

    expect(guide.stops.map((stop) => stop.findings.map((finding) => [finding.file, finding.score]))).toEqual([
      [],
      [
        ["src/dto.ts", 80],
        ["src/a.ts", 50],
      ],
    ]);

    expect(guide.stops[1]?.findings[0]).toEqual({
      file: "src/dto.ts",
      start_line: 2,
      end_line: 3,
      title: "Finding in src/dto.ts",
      priority: "P1",
      score: 80,
    });

    expect(guide.otherFindings.map((finding) => finding.file)).toEqual(["src/other.ts"]);
    expect(guide.mechanical).toEqual([{ path: "bun.lock", rule: "lockfile" }]);
    expect(guide.notReviewed).toEqual(["src/route.ts"]);
  });

  test("the published findings are those the judge labelled and the review does not store", () => {
    const error = { ...judged("src/a.ts", 0, "stored"), judge_error: "x" } as unknown as JudgedFinding;
    const summary = judged("src/a.ts", 50, "summary");
    const inline = judged("src/c.ts", 90, "inline");
    const stored = judged("src/b.ts", 5, "stored");

    expect(publishedFindings([summary, stored, error, inline])).toEqual([summary, inline] as ReturnType<
      typeof publishedFindings
    >);
  });
});
