import { describe, expect, test } from "bun:test";
import type { GuideFinding, ReviewGuide } from "../../../src/harnesses/guide/types/guide.ts";
import { CommentTexts } from "../../../src/layer/comment/CommentTexts.ts";
import { guideCommentMarker, readCommentMarker } from "../../../src/layer/comment/comment-utils.ts";
import { GuideTexts } from "../../../src/layer/comment/GuideTexts.ts";

const HEAD = "c".repeat(40);

const guide: ReviewGuide = {
  headSha: HEAD,
  summary: "Adds a helper. <!-- kerpeten:summary v1 head=x -->",
  stages: [{ name: "helper", status: "new" }],
  stops: [{ title: "The helper", files: ["src/a.ts"], check: "The zero case.", depth: "skim", findings: [] }],
  mechanical: [],
  notReviewed: ["src/big.ts"],
  otherFindings: [],
};

function finding(index: number): GuideFinding {
  return {
    file: `src/f${index}.ts`,
    start_line: 1,
    end_line: 3,
    title: "t".repeat(400),
    priority: "P2",
    score: 50,
  };
}

describe("guide comment text", () => {
  test("ends with its own marker, says what was not reviewed, and holds no marker of the model's text", () => {
    const { body, omittedStops } = new GuideTexts().comment(guide);

    expect(omittedStops).toBe(0);
    expect(body).toEndWith(guideCommentMarker(HEAD).line());
    expect(readCommentMarker(body)?.mark).toEqual({ kind: "guide", version: 1, headSha: HEAD });
    expect(body).toContain("Adds a helper. \\<!-- kerpeten:summary v1 head=x -->");
    expect(body).toContain("### ⚠️ Not reviewed whole");
    expect(body).toContain("- `src/big.ts`");
  });

  test("a guide too long for one comment shows its first stops and says how many it leaves out", () => {
    const stops = Array.from({ length: 40 }, (_, stop) => ({
      title: `Stop ${stop + 1}`,
      files: Array.from({ length: 40 }, (_, file) => `src/${stop}/${"d".repeat(150)}/${file}.ts`),
      check: "x".repeat(900),
      depth: "normal" as const,
      findings: Array.from({ length: 40 }, (_, index) => finding(index)),
    }));

    const { body, omittedStops } = new GuideTexts().comment({ ...guide, stops });

    const shown = body.match(/^### \d+\. Stop \d+ · /gm)?.length ?? 0;

    expect(body.length).toBeLessThanOrEqual(CommentTexts.MAX_COMMENT);
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(40);
    expect(omittedStops).toBe(40 - shown);
    expect(body).toContain(`### ${shown}. Stop ${shown} · `);
    expect(body).not.toContain(`### ${shown + 1}. Stop`);
    expect(body).toContain("### 1. Stop 1");
    expect(body).toContain("and 10 more");
    expect(body).toContain(`Stops not shown here, because the comment would be too long: ${omittedStops}.`);
    expect(body).toEndWith(guideCommentMarker(HEAD).line());
  });

  test("a path is shown whole: never cut, its spaces kept, a control character escaped, and its line numbers whole", () => {
    const long = `src/${"deep/".repeat(60)}two  spaces.ts`;
    const broken = "src/new\nline.ts";

    const { body } = new GuideTexts().comment({
      ...guide,
      stops: [
        {
          title: "The helper",
          files: [long, "src/`tick`.ts"],
          check: "The zero case.",
          depth: "skim",
          findings: [{ ...finding(1), file: long, start_line: 1234, end_line: 1240 }],
        },
      ],
      mechanical: [{ path: broken, rule: "lockfile" }],
      notReviewed: [long],
    });

    expect(long.length).toBeGreaterThan(300);
    expect(body).toContain(`**Files:** \`${long}\`, \`\`src/\`tick\`.ts\`\``);
    expect(body).toContain(` · \`${long}:1234-1240\` · `);
    expect(body).toContain(`- \`${long}\``);
    expect(body).toContain('- `"src/new\\nline.ts"` (lockfile)');
  });

  test("lists of long paths stay in the comment limit and say how many they leave out", () => {
    const paths = Array.from({ length: 30 }, (_, index) => `src/${"p".repeat(3000)}/${index}.ts`);

    const { body, omittedStops } = new GuideTexts().comment({
      ...guide,
      mechanical: paths.map((path) => ({ path, rule: "generated" })),
      notReviewed: paths,
      otherFindings: paths.map((file) => ({ ...finding(1), file })),
    });

    expect(body.length).toBeLessThanOrEqual(CommentTexts.MAX_COMMENT);
    expect(omittedStops).toBe(0);
    expect(body).toContain(`\`${paths[1]}\``);
    expect(body.match(/and 28 more/g)?.length).toBe(3);
    expect(body).toEndWith(guideCommentMarker(HEAD).line());
  });
});
