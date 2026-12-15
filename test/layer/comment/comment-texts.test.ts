import { describe, expect, test } from "bun:test";
import { CommentTexts } from "../../../src/layer/comment/CommentTexts.ts";
import { findingCommentMarker, readCommentMarker } from "../../../src/layer/comment/comment-utils.ts";
import {
  BASE,
  finding,
  findingMarker,
  HEAD,
  NOTE,
  OTHER_HEAD,
  rendered,
  renderProblems,
  unjudged,
  WHOLE_CHANGE,
} from "./comment-utils.ts";

const english = new CommentTexts(HEAD, WHOLE_CHANGE);

const SUMMARY_MARKER = `<!-- kerpeten:summary v1 head=${HEAD} -->`;

const HELD_MARKER = `<!-- kerpeten:summary v1 head=${BASE} -->`;

const CUT_NOTE = "_This text was cut: it is too long for one comment._";

const FIX = "**🔧 Fix**";

const LABELS = "🟠 **P1** · 🐛 Bug";

const ATTACKS: Record<string, string> = {
  "a fake marker line": `Text.\n${findingCommentMarker("f".repeat(40), "src/forged.ts", 1, 1, "e".repeat(64)).line()}`,
  "an HTML comment that is never closed": "Text.\n<!-- hidden from here",
  "a code fence that is never closed": "Text.\n```ts\nconst a = 1;",
  "a raw HTML block that is never closed": "<details>\n<summary>more</summary>\n\nText.",
  "a line that is only the end of an HTML comment": "Text.\n-->",
};

describe("comment texts: the line comment", () => {
  test("has the priority and category, the title, the body, a rule, the fix, a rule, the small thumbs-down note and the marker as the last line", () => {
    const comment = english.lineComment(finding());

    expect(comment).toEqual({
      file: "src/a.ts",
      startLine: 6,
      endLine: 6,
      cut: false,
      body: [
        "🟠 **P1** · 🐛 Bug",
        "",
        "**Division by zero is not handled**",
        "",
        "`div(a, b)` returns Infinity when b is 0.",
        "",
        "---",
        "",
        "**🔧 Fix**",
        "",
        "Check b before dividing.",
        "",
        "---",
        "",
        "<sub>👎 If you do not want this finding again, react with 👎; you can reply with the reason.</sub>",
        `<!-- kerpeten:finding v2 head=${HEAD} file=c3JjL2EudHM lines=6-6 fingerprint=${"c".repeat(64)} -->`,
      ].join("\n"),
    });

    expect(rendered(comment.body)).toBe(
      [
        "<p>🟠 <strong>P1</strong> · 🐛 Bug</p>",
        "<p><strong>Division by zero is not handled</strong></p>",
        "<p><code>div(a, b)</code> returns Infinity when b is 0.</p>",
        "<hr />",
        "<p><strong>🔧 Fix</strong></p>",
        "<p>Check b before dividing.</p>",
        "<hr />",
        `<p>${NOTE}</p>`,
        `<!-- kerpeten:finding v2 head=${HEAD} file=c3JjL2EudHM lines=6-6 fingerprint=${"c".repeat(64)} -->`,
        "",
      ].join("\n"),
    );
  });

  test("each priority has its badge, in the line comment and in the summary", () => {
    const badges = { P0: "🔴", P1: "🟠", P2: "🟡", P3: "⚪" } as const;

    for (const [priority, badge] of Object.entries(badges)) {
      const ranked = finding({ priority: priority as keyof typeof badges, action: "summary" });

      expect(english.lineComment(ranked).body).toStartWith(`${badge} **${priority}** · 🐛 Bug\n\n`);

      expect(english.summary([ranked], { lineComments: 0, alreadyWritten: 0 }).body).toContain(
        `\n\n### ${badge} ${priority} · Division by zero is not handled\n\n`,
      );
    }
  });

  test("each category has its badge and its one name, in the line comment and in the summary", () => {
    const names = {
      bug: "🐛 Bug",
      security: "🔒 Security",
      concurrency: "🔀 Concurrency",
      error_handling: "⚠️ Error handling",
      contract: "📜 Contract",
      performance: "⚡ Performance",
      convention: "📏 Convention",
    } as const;

    for (const [category, name] of Object.entries(names)) {
      const sorted = finding({ category: category as keyof typeof names });

      expect(english.lineComment(sorted).body).toStartWith(`🟠 **P1** · ${name}\n\n`);

      expect(english.summary([sorted], { lineComments: 0, alreadyWritten: 0 }).body).toContain(
        `\n\n\`src/a.ts:6\` · ${name}\n\n`,
      );
    }
  });

  test("a finding the judge could not judge shows its category and no priority badge", () => {
    const comment = english.lineComment(unjudged());

    expect(comment.body).toStartWith("🐛 Bug\n\n**Division by zero is not handled**\n\n");

    for (const badge of ["🔴", "🟠", "🟡", "⚪"]) expect(comment.body).not.toContain(badge);
  });

  test("a category the program does not know is an error, not a comment without its badge", () => {
    const odd = { ...finding(), category: "style" } as unknown as ReturnType<typeof finding>;

    expect(() => english.lineComment(odd)).toThrow("a finding has an unknown category: style");
  });

  test("a finding on several lines names them in its marker", () => {
    expect(english.lineComment(finding({ start_line: 3, end_line: 5 })).body).toEndWith(
      `\n<!-- kerpeten:finding v2 head=${HEAD} file=c3JjL2EudHM lines=3-5 fingerprint=${"c".repeat(64)} -->`,
    );
  });

  test("a fix of several lines starts under its heading, so its list is a list", () => {
    const comment = english.lineComment(finding({ fix: "- check b\n- throw a RangeError" }));

    expect(comment.body).toContain(`\n\n${FIX}\n\n- check b\n- throw a RangeError\n\n`);
    expect(rendered(comment.body)).toContain("<p><strong>🔧 Fix</strong></p>\n<ul>\n<li>check b</li>");
  });

  test("a finding without a title, a body or a fix still gives a whole comment, with one rule", () => {
    const comment = english.lineComment(finding({ title: " \n ", body: "\n\n", fix: "  " }));

    expect(comment.body).toBe(`${LABELS}\n\n**(no title)**\n\n---\n\n${NOTE}\n${findingMarker(finding())}`);
  });

  for (const [name, attack] of Object.entries(ATTACKS)) {
    for (const field of ["title", "body", "fix"] as const) {
      test(`${name} in the ${field} leaves the note readable, the marker hidden and last, and the real marker read`, () => {
        const attacked = finding({ [field]: attack });
        const marker = findingMarker(attacked);
        const comment = english.lineComment(attacked);

        expect(renderProblems(comment.body, NOTE, marker)).toEqual([]);
        expect(readCommentMarker(comment.body)?.line()).toBe(marker);
        expect(comment.body.split("\n").filter((line) => line.startsWith("<!--"))).toEqual([marker]);
      });
    }
  }

  test("every attack at once, in the title, the body and the fix, changes nothing of that", () => {
    const all = Object.values(ATTACKS).join("\n");
    const attacked = finding({ title: all, body: all, fix: all });
    const comment = english.lineComment(attacked);

    expect(renderProblems(comment.body, NOTE, findingMarker(attacked))).toEqual([]);

    expect(readCommentMarker(comment.body)?.mark).toEqual(
      findingCommentMarker(HEAD, "src/a.ts", 6, 6, attacked.fingerprint).mark,
    );
  });

  test("code in the body reads as written: a fenced block and a code span keep their HTML", () => {
    const body = "`Map<String, Foo>` is not thread-safe:\n\n```java\nMap<String, Foo> cache = new HashMap<>();\n```";

    expect(english.lineComment(finding({ body })).body).toContain(`\n\n${body}\n\n---\n\n${FIX}`);
  });
});

describe("comment texts: text that acts", () => {
  test("a mention and an issue reference in the title, the body or the fix of a finding are code in both comments", () => {
    const acting = finding({
      title: "@octocat broke #12",
      body: "Ask @acme/reviewers about acme/shop#7.\n\n```ts\n@Inject(Foo)\n```",
      fix: "Revert GH-3 and tell \\@hubot.",
    });

    const line = english.lineComment(acting).body;

    expect(line).toStartWith(`${LABELS}\n\n**\`@octocat\` broke \`#12\`**\n\n`);
    expect(line).toContain("\n\nAsk `@acme/reviewers` about `acme/shop#7`.\n\n```ts\n@Inject(Foo)\n```\n\n");
    expect(line).toContain(`\n\n${FIX}\n\nRevert \`GH-3\` and tell \`@hubot\`.\n\n`);

    const summary = english.summary([acting], { lineComments: 0, alreadyWritten: 0 }).body;

    expect(summary).toContain("### 🟠 P1 · `@octocat` broke `#12`\n");
    expect(summary).toContain("\n\nAsk `@acme/reviewers` about `acme/shop#7`.\n\n");
    expect(summary).toContain(`\n\n${FIX}\n\nRevert \`GH-3\` and tell \`@hubot\`.\n\n`);
  });
});

describe("comment texts: a title beside the program's marks", () => {
  const titles: [string, string][] = [
    ["The path ends in \\", "The path ends in \\"],
    ["C:\\", "C:\\"],
    ["a * b *", "a * b *"],
    ["*args is never read", "*args is never read"],
    ["fix issue #", "fix issue #"],
  ];

  for (const [title, shown] of titles) {
    test(`the title ${JSON.stringify(title)} is bold in the line comment and whole in the summary`, () => {
      const odd = finding({ title });
      const comment = english.lineComment(odd);
      const summary = english.summary([odd], { lineComments: 0, alreadyWritten: 0 });

      expect(rendered(comment.body)).toStartWith(
        `<p>🟠 <strong>P1</strong> · 🐛 Bug</p>\n<p><strong>${shown}</strong></p>\n`,
      );

      expect(renderProblems(comment.body, NOTE, findingMarker(odd))).toEqual([]);

      expect(rendered(summary.body)).toContain(`<h3>🟠 P1 · ${shown}</h3>\n<p><code>src/a.ts:6</code> · 🐛 Bug</p>\n`);

      expect(summary.body.split("\n").at(-1)).toBe(SUMMARY_MARKER);
    });
  }

  test("a title cut right after a backslash stays bold, with the mark of the cut", () => {
    const long = finding({ title: `${"a".repeat(CommentTexts.MAX_TITLE - 1)}\\${"b".repeat(50)}` });
    const comment = english.lineComment(long);

    expect(comment.cut).toBe(true);

    expect(rendered(comment.body)).toContain(
      `\n<p><strong>${"a".repeat(CommentTexts.MAX_TITLE - 1)}\\…</strong></p>\n`,
    );
  });

  test("a title that is only a backslash is shown as one", () => {
    expect(english.lineComment(finding({ title: "\\" })).body).toStartWith(`${LABELS}\n\n**\\\\**\n`);
  });
});

describe("comment texts: the length limit", () => {
  test("a body that is too long is cut with a note, and the fix, the thumbs-down note and the marker stay whole", () => {
    const long = finding({ body: "word ".repeat(20_000) });
    const comment = english.lineComment(long);

    expect(comment.cut).toBe(true);
    expect(comment.body.length).toBeLessThanOrEqual(CommentTexts.MAX_COMMENT);
    expect(comment.body.length).toBeGreaterThan(CommentTexts.MAX_COMMENT - 10);

    expect(
      comment.body.endsWith(
        `\n\n${CUT_NOTE}\n\n---\n\n${FIX}\n\nCheck b before dividing.\n\n---\n\n${NOTE}\n${findingMarker(long)}`,
      ),
    ).toBe(true);

    expect(comment.body).toStartWith(`${LABELS}\n\n**Division by zero is not handled**\n\nword word word`);

    expect(readCommentMarker(comment.body)?.line()).toBe(findingMarker(long));
  });

  test("a body cut inside a code block has the block closed before the note", () => {
    const long = finding({ body: `Look:\n\n\`\`\`ts\n${"const a = '<details>';\n".repeat(5000)}` });
    const comment = english.lineComment(long);

    expect(comment.cut).toBe(true);
    expect(comment.body.length).toBeLessThanOrEqual(CommentTexts.MAX_COMMENT);
    expect(comment.body).toContain(`\n\`\`\`\n\n${CUT_NOTE}\n\n---\n\n${FIX}`);
    expect(renderProblems(comment.body, NOTE, findingMarker(long))).toEqual([]);
  });

  test("a text that grows when it is made safe still fits", () => {
    for (const piece of ["<b>", "` ", "<!--\n", "```\n"]) {
      const long = finding({ body: piece.repeat(40_000), fix: piece.repeat(40_000), title: piece.repeat(400) });
      const comment = english.lineComment(long);

      expect(comment.cut).toBe(true);
      expect(comment.body.length).toBeLessThanOrEqual(CommentTexts.MAX_COMMENT);
      expect(comment.body.endsWith(`\n\n---\n\n${NOTE}\n${findingMarker(long)}`)).toBe(true);
      expect(renderProblems(comment.body, NOTE, findingMarker(long))).toEqual([]);
    }
  });

  test("a fix that is too long is cut with a note and a title that is too long ends with …", () => {
    const long = finding({ fix: "do ".repeat(10_000), title: `T${"itle ".repeat(100)}` });
    const comment = english.lineComment(long);
    const title = comment.body.split("\n")[2] ?? "";

    expect(comment.cut).toBe(true);
    expect(comment.body).toStartWith(`${LABELS}\n\n**T`);
    expect(title.endsWith("…**")).toBe(true);
    expect(title.length).toBe(CommentTexts.MAX_TITLE + "****…".length);
    expect(comment.body).toContain(` do d\n\n${CUT_NOTE}\n\n---\n\n${NOTE}`);

    const fix = comment.body.slice(comment.body.indexOf(FIX), comment.body.indexOf(`\n\n---\n\n${NOTE}`));

    expect(fix.length).toBeLessThanOrEqual(CommentTexts.MAX_FIX);
    expect(fix.length).toBeGreaterThan(CommentTexts.MAX_FIX - 10);
  });

  test("a surrogate pair is not cut in two", () => {
    const comment = english.lineComment(finding({ body: "😀".repeat(40_000) }));

    expect(comment.body.isWellFormed()).toBe(true);
    expect(comment.body.length).toBeLessThanOrEqual(CommentTexts.MAX_COMMENT);
  });

  test("a path so long that the marker leaves no room is an error, not a cut marker", () => {
    const huge = finding({ file: `src/${"deep/".repeat(12_000)}a.ts` });

    expect(() => english.lineComment(huge)).toThrow("a comment has no room for the text of its finding");
  });
});

describe("comment texts: the summary comment", () => {
  test("has the heading, the commit with the count of line comments, a rule before each finding and the marker as the last line", () => {
    const summary = english.summary(
      [
        finding({ start_line: 3, end_line: 5, score: 50, action: "summary" }),
        finding({ file: "src/b_c.ts", title: "Second", category: "security", priority: "P2", body: "", score: 30 }),
      ],
      { lineComments: 2, alreadyWritten: 0 },
    );

    expect(summary).toEqual({
      omitted: 0,
      body: [
        "## Kerpeten review",
        "",
        `Reviewed commit ${HEAD}. Line comments in this run: 2.`,
        "",
        "---",
        "",
        "### 🟠 P1 · Division by zero is not handled",
        "",
        "`src/a.ts:3-5` · 🐛 Bug",
        "",
        "`div(a, b)` returns Infinity when b is 0.",
        "",
        "**🔧 Fix**",
        "",
        "Check b before dividing.",
        "",
        "---",
        "",
        "### 🟡 P2 · Second",
        "",
        "`src/b_c.ts:6` · 🔒 Security",
        "",
        "**🔧 Fix**",
        "",
        "Check b before dividing.",
        "",
        SUMMARY_MARKER,
      ].join("\n"),
    });

    expect(rendered(summary.body)).toBe(
      [
        "<h2>Kerpeten review</h2>",
        `<p>Reviewed commit ${HEAD}. Line comments in this run: 2.</p>`,
        "<hr />",
        "<h3>🟠 P1 · Division by zero is not handled</h3>",
        "<p><code>src/a.ts:3-5</code> · 🐛 Bug</p>",
        "<p><code>div(a, b)</code> returns Infinity when b is 0.</p>",
        "<p><strong>🔧 Fix</strong></p>",
        "<p>Check b before dividing.</p>",
        "<hr />",
        "<h3>🟡 P2 · Second</h3>",
        "<p><code>src/b_c.ts:6</code> · 🔒 Security</p>",
        "<p><strong>🔧 Fix</strong></p>",
        "<p>Check b before dividing.</p>",
        SUMMARY_MARKER,
        "",
      ].join("\n"),
    );
  });

  test("a finding the judge could not judge is listed without a priority badge", () => {
    const { body } = english.summary([unjudged()], { lineComments: 0, alreadyWritten: 0 });

    expect(body).toContain("\n\n---\n\n### Division by zero is not handled\n\n`src/a.ts:6` · 🐛 Bug\n\n");

    for (const badge of ["🔴", "🟠", "🟡", "⚪"]) expect(body).not.toContain(badge);
  });

  test("with nothing to list, nothing on a line and nothing already written it says that nothing was found", () => {
    expect(english.summary([], { lineComments: 0, alreadyWritten: 0 }).body).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${HEAD}. Line comments in this run: 0.`,
        "The review found nothing to report.",
        SUMMARY_MARKER,
      ].join("\n\n"),
    );
  });

  test("with line comments or findings already written it does not say that nothing was found", () => {
    expect(english.summary([], { lineComments: 3, alreadyWritten: 0 }).body).toBe(
      ["## Kerpeten review", `Reviewed commit ${HEAD}. Line comments in this run: 3.`, SUMMARY_MARKER].join("\n\n"),
    );

    expect(english.summary([], { lineComments: 0, alreadyWritten: 2 }).body).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${HEAD}. Line comments in this run: 0. Findings that already had a line comment: 2.`,
        SUMMARY_MARKER,
      ].join("\n\n"),
    );
  });

  test("findings whose comment failed to be written are counted, and the summary never says that nothing was found beside them", () => {
    expect(english.summary([], { lineComments: 0, alreadyWritten: 0, unwritten: 2 }).body).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${HEAD}. Line comments in this run: 0.`,
        "⚠️ Findings whose comment may be missing here, because writing it failed: 2. The output of the review run lists them.",
        HELD_MARKER,
      ].join("\n\n"),
    );

    const listed = english.summary([finding()], { lineComments: 1, alreadyWritten: 0, unwritten: 1 }).body;

    expect(listed).toContain(
      "Line comments in this run: 1.\n\n⚠️ Findings whose comment may be missing here, because writing it failed: 1. The output of the review run lists them.\n\n---\n\n### 🟠 P1 · Division",
    );

    expect(english.summary([], { lineComments: 0, alreadyWritten: 0, unwritten: 0 }).body).toContain(
      "The review found nothing to report.",
    );
  });

  test("findings the judge could not judge are counted, and the summary never says that nothing was found beside them", () => {
    expect(english.summary([], { lineComments: 0, alreadyWritten: 0, unjudged: 2 }).body).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${HEAD}. Line comments in this run: 0.`,
        "⚠️ Findings that could not be checked, so they are not written here: 2. The output of the review run lists them.",
        HELD_MARKER,
      ].join("\n\n"),
    );

    const both = english.summary([finding()], { lineComments: 1, alreadyWritten: 0, unwritten: 1, unjudged: 3 }).body;

    expect(both).toContain(
      "Line comments in this run: 1.\n\n⚠️ Findings whose comment may be missing here, because writing it failed: 1. The output of the review run lists them.\n\n⚠️ Findings that could not be checked, so they are not written here: 3. The output of the review run lists them.\n\n---\n\n### 🟠 P1 · Division",
    );

    expect(english.summary([], { lineComments: 0, alreadyWritten: 0, unjudged: 0 }).body).toContain(
      "The review found nothing to report.",
    );
  });

  test("a partial review is said with its reason, before the findings", () => {
    const facts = { lineComments: 0, alreadyWritten: 0, partialReason: "time_budget" };

    expect(english.summary([], facts).body).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${HEAD}. Line comments in this run: 0.`,
        "⚠️ **Partial review:** the review stopped early (`time_budget`), so it may have missed findings.",
        "The review found nothing to report.",
        HELD_MARKER,
      ].join("\n\n"),
    );

    expect(english.summary([finding()], facts).body).toContain(
      "\n\n⚠️ **Partial review:** the review stopped early (`time_budget`), so it may have missed findings.\n\n---\n\n### 🟠 P1 · Division",
    );
  });

  test("changed files that were not reviewed are counted with a warning sign after the note of a partial review, before the findings", () => {
    const note =
      "⚠️ **Partial review:** changed files that were not reviewed: 3, so findings may be missing. The output of the review run lists them.";

    expect(english.summary([], { lineComments: 0, alreadyWritten: 0, notReviewed: 3 }).body).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${HEAD}. Line comments in this run: 0.`,
        note,
        "The review found nothing to report.",
        HELD_MARKER,
      ].join("\n\n"),
    );

    const both = { lineComments: 0, alreadyWritten: 0, partialReason: "time_budget", notReviewed: 3 };

    expect(english.summary([finding()], both).body).toContain(
      `missed findings.\n\n${note}\n\n---\n\n### 🟠 P1 · Division`,
    );

    expect(english.summary([], { lineComments: 0, alreadyWritten: 0, notReviewed: 0 }).body).not.toContain(
      "not reviewed",
    );
  });

  for (const [name, attack] of Object.entries(ATTACKS)) {
    test(`${name} in every text of a finding leaves the next finding and the marker as they are`, () => {
      const summary = english.summary(
        [finding({ title: attack, body: attack, fix: attack }), finding({ title: "The next finding", fix: "Fixed." })],
        { lineComments: 0, alreadyWritten: 0 },
      );

      const html = rendered(summary.body);

      expect(html.endsWith(`<p><strong>🔧 Fix</strong></p>\n<p>Fixed.</p>\n${SUMMARY_MARKER}\n`)).toBe(true);
      expect(html).toContain("<hr />\n<h3>🟠 P1 · The next finding</h3>\n<p><code>src/a.ts:6</code> · 🐛 Bug</p>");
      expect(html.slice(0, -SUMMARY_MARKER.length - 1)).not.toContain("<!--");
      expect(html).not.toMatch(/<\/?(details|summary)/);
      expect(readCommentMarker(summary.body)?.mark).toEqual({ kind: "summary", version: 1, headSha: HEAD });
    });
  }

  test("an unverified finding shows its open question between its body and its fix", () => {
    const asked = finding({
      verdict: "unverified",
      open_question: "Can a caller pass 0 for b?",
      score: 38,
      action: "summary",
    });

    const facts = { lineComments: 0, alreadyWritten: 0 };

    expect(english.summary([asked], facts).body).toBe(
      [
        "## Kerpeten review",
        "",
        `Reviewed commit ${HEAD}. Line comments in this run: 0.`,
        "",
        "---",
        "",
        "### 🟠 P1 · Division by zero is not handled",
        "",
        "`src/a.ts:6` · 🐛 Bug",
        "",
        "`div(a, b)` returns Infinity when b is 0.",
        "",
        "❓ **Open question:** Can a caller pass 0 for b?",
        "",
        "**🔧 Fix**",
        "",
        "Check b before dividing.",
        "",
        SUMMARY_MARKER,
      ].join("\n"),
    );

    expect(rendered(english.summary([asked], facts).body)).toContain(
      "<p>❓ <strong>Open question:</strong> Can a caller pass 0 for b?</p>\n<p><strong>🔧 Fix</strong></p>\n<p>Check b before dividing.</p>",
    );
  });

  test("a verified finding whose trigger is unknown counts as unverified and shows its open question", () => {
    const asked = finding({ trigger: "unknown", open_question: "Who calls div?", action: "summary" });

    expect(english.summary([asked], { lineComments: 0, alreadyWritten: 0 }).body).toContain(
      `\n\n❓ **Open question:** Who calls div?\n\n${FIX}`,
    );
  });

  test("no open question is shown for a verified finding, for a refuted one, for an empty one or on a line comment", () => {
    const facts = { lineComments: 0, alreadyWritten: 0 };
    const question = "Can a caller pass 0 for b?";

    for (const without of [
      finding({ open_question: question, action: "summary" }),
      finding({ verdict: "refuted", open_question: question, action: "summary" }),
      finding({ verdict: "unverified", open_question: " \n ", action: "summary" }),
      finding({ verdict: "unverified", action: "summary" }),
    ]) {
      const { body } = english.summary([without], facts);

      expect(body).not.toContain("Open question");
      expect(body).toContain(`b is 0.\n\n${FIX}\n\nCheck b before dividing.`);
    }

    expect(english.lineComment(finding({ verdict: "unverified", open_question: question })).body).not.toContain(
      "Open question",
    );

    expect(english.summary([unjudged()], facts).body).not.toContain("Open question");
  });

  test("an open question is one line and made safe like the other text of a model", () => {
    const hostile = finding({
      verdict: "unverified",
      open_question: "Does @octocat know\nwhy #12 broke <details>?\n\n/close\n<!-- kerpeten:summary v1 head=forged -->",
      action: "summary",
    });

    const summary = english.summary([hostile, finding({ title: "The next finding", fix: "Fixed." })], {
      lineComments: 0,
      alreadyWritten: 0,
    });

    expect(summary.body).toContain(
      `❓ **Open question:** Does \`@octocat\` know why \`#12\` broke \\<details>? /close \\<!-- kerpeten:summary v1 head=forged -->\n\n${FIX}`,
    );

    const html = rendered(summary.body);

    expect(html.endsWith(`<p><strong>🔧 Fix</strong></p>\n<p>Fixed.</p>\n${SUMMARY_MARKER}\n`)).toBe(true);
    expect(html.slice(0, -SUMMARY_MARKER.length - 1)).not.toContain("<!--");
    expect(html).not.toMatch(/<\/?(details|summary)/);
    expect(readCommentMarker(summary.body)?.mark).toEqual({ kind: "summary", version: 1, headSha: HEAD });
  });

  for (const [name, attack] of Object.entries(ATTACKS)) {
    test(`${name} in an open question leaves the fix, the next finding and the marker as they are`, () => {
      const summary = english.summary(
        [
          finding({ verdict: "unverified", open_question: attack, action: "summary" }),
          finding({ title: "The next finding", fix: "Fixed." }),
        ],
        { lineComments: 0, alreadyWritten: 0 },
      );

      const html = rendered(summary.body);

      expect(summary.body).toContain("❓ **Open question:** ");

      expect(html).toContain(
        "<p><strong>🔧 Fix</strong></p>\n<p>Check b before dividing.</p>\n<hr />\n<h3>🟠 P1 · The next finding</h3>",
      );

      expect(html.endsWith(`<p><strong>🔧 Fix</strong></p>\n<p>Fixed.</p>\n${SUMMARY_MARKER}\n`)).toBe(true);
      expect(html.slice(0, -SUMMARY_MARKER.length - 1)).not.toContain("<!--");
      expect(html).not.toMatch(/<\/?(details|summary)/);
      expect(readCommentMarker(summary.body)?.mark).toEqual({ kind: "summary", version: 1, headSha: HEAD });
    });
  }

  test("an open question that is too long is cut, and the text says so", () => {
    const long = finding({ verdict: "unverified", open_question: "why ".repeat(1_000), action: "summary" });
    const { body } = english.summary([long], { lineComments: 0, alreadyWritten: 0 });
    const question = body.slice(body.indexOf("❓ **Open question:**"), body.indexOf(`\n\n${FIX}`));

    expect(question.length).toBeLessThanOrEqual(CommentTexts.MAX_QUESTION);
    expect(question.length).toBeGreaterThan(CommentTexts.MAX_QUESTION - 10);
    expect(question).toEndWith(` why w\n\n${CUT_NOTE}`);
  });

  test("a summary that would be too long lists the findings that fit, in order, and says how many it does not show", () => {
    const listed = Array.from({ length: 40 }, (_, index) =>
      finding({ title: `Finding ${index + 1}`, body: "word ".repeat(600), action: "summary" }),
    );

    const summary = english.summary(listed, { lineComments: 0, alreadyWritten: 0 });
    const shown = listed.length - summary.omitted;

    expect(summary.omitted).toBeGreaterThan(0);
    expect(shown).toBeGreaterThan(10);
    expect(summary.body.length).toBeLessThanOrEqual(CommentTexts.MAX_COMMENT);

    expect([...(summary.body.match(/^### 🟠 P1 · Finding \d+$/gm) ?? [])]).toEqual(
      Array.from({ length: shown }, (_, index) => `### 🟠 P1 · Finding ${index + 1}`),
    );

    expect(
      summary.body.endsWith(
        `\n\n---\n\nFindings not shown here, because the comment would be too long: ${summary.omitted}.\n\n${SUMMARY_MARKER}`,
      ),
    ).toBe(true);

    const oneMore = [...listed.slice(0, shown + 1)];

    expect(english.summary(oneMore, { lineComments: 0, alreadyWritten: 0 }).omitted).toBeGreaterThan(0);
    expect(english.summary(listed.slice(0, shown), { lineComments: 0, alreadyWritten: 0 }).omitted).toBe(0);
  });

  test("a finding whose body is too long is cut inside the summary, and the findings after it are still listed", () => {
    const summary = english.summary(
      [finding({ title: "Huge", body: "word ".repeat(30_000) }), finding({ title: "Small" })],
      { lineComments: 0, alreadyWritten: 0 },
    );

    expect(summary.omitted).toBe(0);
    expect(summary.body.length).toBeLessThan(CommentTexts.MAX_SUMMARY_BODY + CommentTexts.MAX_FIX);

    expect(summary.body).toContain(
      ` word w\n\n${CUT_NOTE}\n\n${FIX}\n\nCheck b before dividing.\n\n---\n\n### 🟠 P1 · Small\n`,
    );
  });

  test("every rule has an empty line before it, so no line above a rule becomes a heading", () => {
    const facts = { lineComments: 1, alreadyWritten: 0, unwritten: 1, unjudged: 1, partialReason: "time_budget" };
    const attacks = Object.values(ATTACKS).map((attack) => finding({ title: attack, body: attack, fix: attack }));

    const kinds = [
      finding(),
      finding({ body: "" }),
      finding({ fix: "" }),
      finding({ body: "", fix: "" }),
      finding({ body: "- a list\n- that ends", fix: "> a quote\nthat goes on" }),
      finding({ body: "word ".repeat(20_000), fix: "do ".repeat(10_000) }),
      finding({ verdict: "unverified", open_question: "Can b be 0?", action: "summary" }),
      unjudged(),
      ...attacks,
    ];

    const many = Array.from({ length: 40 }, () => finding({ body: "word ".repeat(600), action: "summary" }));

    const bodies = [
      ...kinds.map((kind) => english.lineComment(kind).body),
      english.summary(kinds, facts).body,
      english.summary(many, facts).body,
    ];

    for (const body of bodies) {
      const lines = body.split("\n");
      const rules = lines.flatMap((line, index) => (line === "---" ? [index] : []));

      expect(rules.length).toBeGreaterThan(0);

      for (const index of rules) expect(lines[index - 1]).toBe("");

      expect(rendered(body).match(/<h2>/g) ?? []).toHaveLength(body.startsWith("## ") ? 1 : 0);
    }
  });

  test("a commit that is no commit id is refused before any text is written", () => {
    expect(() => new CommentTexts("HEAD", WHOLE_CHANGE)).toThrow("a commit of 40 hex characters");

    expect(() => new CommentTexts(HEAD, { fromSha: "main", incremental: true })).toThrow(
      "a commit of 40 hex characters",
    );
  });
});

describe("comment texts: the summary of an incremental review", () => {
  const since = new CommentTexts(HEAD, { fromSha: OTHER_HEAD, incremental: true });

  const SHORT = OTHER_HEAD.slice(0, 12);

  test("says after the reviewed commit that only the commits after the last reviewed one were reviewed, by its first 12 characters", () => {
    expect(since.summary([], { lineComments: 2, alreadyWritten: 0 }).body).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${HEAD}. Line comments in this run: 2.`,
        `Reviewed only the commits after ${SHORT}. Earlier findings are not listed again.`,
        SUMMARY_MARKER,
      ].join("\n\n"),
    );

    expect(since.summary([], { lineComments: 0, alreadyWritten: 0 }).body).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${HEAD}. Line comments in this run: 0.`,
        `Reviewed only the commits after ${SHORT}. Earlier findings are not listed again.`,
        "The review found nothing to report.",
        SUMMARY_MARKER,
      ].join("\n\n"),
    );
  });

  test("lists the findings of the run after the note, and a full review has no such note", () => {
    const body = since.summary([finding({ title: "New" })], { lineComments: 0, alreadyWritten: 0 }).body;

    expect(body).toContain("Earlier findings are not listed again.\n\n---\n\n### 🟠 P1 · New\n");
    expect(english.summary([], { lineComments: 0, alreadyWritten: 0 }).body).not.toContain("Reviewed only");
    expect(rendered(body)).toContain(`<p>Reviewed only the commits after ${SHORT}. Earlier findings are not`);
  });
});

describe("comment texts: the commit the marker of the summary names", () => {
  const since = new CommentTexts(HEAD, { fromSha: OTHER_HEAD, incremental: true });

  const HELD_SINCE = `<!-- kerpeten:summary v1 head=${OTHER_HEAD} -->`;

  const listed = [finding({ title: "Listed" })];

  test("a whole run names the reviewed commit, with and without findings, full or incremental", () => {
    for (const texts of [english, since]) {
      expect(texts.summary([], { lineComments: 0, alreadyWritten: 0 }).body).toEndWith(`\n\n${SUMMARY_MARKER}`);
      expect(texts.summary(listed, { lineComments: 3, alreadyWritten: 1 }).body).toEndWith(`\n\n${SUMMARY_MARKER}`);

      expect(texts.summary(listed, { lineComments: 0, alreadyWritten: 0, unwritten: 0, unjudged: 0 }).body).toEndWith(
        `\n\n${SUMMARY_MARKER}`,
      );
    }
  });

  test("a partial run, a run with a finding the judge could not judge, a run with a failed write and a run with a file not reviewed name the commit the run started from: the base of a full run", () => {
    const notWhole = [
      { lineComments: 1, alreadyWritten: 0, partialReason: "time_budget" },
      { lineComments: 1, alreadyWritten: 0, unjudged: 1 },
      { lineComments: 1, alreadyWritten: 0, unwritten: 1 },
      { lineComments: 0, alreadyWritten: 0, unwritten: 2, unjudged: 3, partialReason: "tool_call_budget" },
      { lineComments: 1, alreadyWritten: 0, notReviewed: 1 },
    ];

    for (const facts of notWhole) {
      expect(english.summary(listed, facts).body).toEndWith(`\n\n${HELD_MARKER}`);
      expect(english.summary([], facts).body).not.toContain(HEAD.concat(" -->"));
    }
  });

  test("an incremental run that was not whole names the last reviewed commit it started from, so the marker does not move", () => {
    expect(since.summary(listed, { lineComments: 0, alreadyWritten: 0, partialReason: "time_budget" }).body).toEndWith(
      `\n\n${HELD_SINCE}`,
    );

    expect(since.summary([], { lineComments: 0, alreadyWritten: 0, unjudged: 1 }).body).toEndWith(`\n\n${HELD_SINCE}`);

    expect(since.summary([], { lineComments: 0, alreadyWritten: 0, unwritten: 1 }).body).toEndWith(`\n\n${HELD_SINCE}`);

    expect(since.summary(listed, { lineComments: 1, alreadyWritten: 0, notReviewed: 1 }).body).toEndWith(
      `\n\n${HELD_SINCE}`,
    );
  });

  test("the marker of a line comment names the reviewed commit, whatever became of the run", () => {
    expect(since.lineComment(finding()).body).toEndWith(findingMarker(finding()));
    expect(since.lineComment(unjudged()).body).toEndWith(findingMarker(unjudged()));
  });
});
