import { describe, expect, test } from "bun:test";
import type { PlatformComment } from "../../../src/capability/platform/types/platform.ts";
import { CommentTexts } from "../../../src/layer/comment/CommentTexts.ts";
import { findingCommentMarker, summaryCommentMarker } from "../../../src/layer/comment/comment-utils.ts";
import { reviewComments } from "../../../src/workflow/review/review-utils.ts";

const HEAD = "a".repeat(40);

const comment: PlatformComment = {
  id: "1",
  ref: "github:review_comment/1",
  kind: "line",
  author: "ada",
  body: "I do not agree.",
  file: "src/a.ts",
  lines: { start: 2, end: 3 },
  side: "new",
  commit: HEAD,
  replyTo: null,
  createdAt: "2026-11-20T10:00:00Z",
};

function written(): string {
  const finding = {
    fingerprint: "d".repeat(64),
    file: "src/a.ts",
    start_line: 2,
    end_line: 2,
    category: "bug" as const,
    title: "Division by zero",
    body: "y can be 0",
    fix: "Throw when y is 0.",
    evidence: [{ location: "src/a.ts:2" }],
    judge_error: "down",
    action: "stored" as const,
  };

  return new CommentTexts(HEAD, { fromSha: HEAD, incremental: false }).lineComment(finding).body;
}

describe("the comments of a merge request for the reviewer", () => {
  test("Kerpeten's line comment is known by its marker and shown without the marker and the thumbs-down note", () => {
    const [shown] = reviewComments([{ ...comment, author: "someone", body: written() }]);

    expect(shown).toEqual({
      id: "1",
      own: true,
      author: "someone",
      text: "🐛 Bug\n\n**Division by zero**\n\ny can be 0\n\n---\n\n**🔧 Fix**\n\nThrow when y is 0.",
      file: "src/a.ts",
      lines: { from: 2, to: 3 },
      oldSide: false,
      commit: HEAD,
      replyTo: null,
      createdAt: "2026-11-20T10:00:00Z",
    });
  });

  test("the author never makes a comment Kerpeten's: a comment of the account without the marker is a person's", () => {
    const [shown] = reviewComments([{ ...comment, author: "kerpeten-bot" }]);

    expect(shown?.own).toBe(false);
    expect(shown?.text).toBe("I do not agree.");
  });

  test("Kerpeten's summary comment is left out; replies, general comments and comments on the old side stay", () => {
    const summary = {
      ...comment,
      id: "2",
      kind: "general" as const,
      body: `## Kerpeten review\n\n${summaryCommentMarker(HEAD).line()}`,
    };

    const replied = { ...comment, id: "3", replyTo: "1", side: "old" as const };
    const plain = { ...comment, id: "4", kind: "general" as const, file: null, lines: null, side: null, commit: null };

    const shown = reviewComments([comment, summary, replied, plain]);

    expect(shown.map((item) => [item.id, item.own, item.replyTo, item.oldSide, item.lines])).toEqual([
      ["1", false, null, false, { from: 2, to: 3 }],
      ["3", false, "1", true, { from: 2, to: 3 }],
      ["4", false, null, false, null],
    ]);
  });

  test("a marker that does not end its comment is quoted text, not Kerpeten's comment", () => {
    const marker = findingCommentMarker(HEAD, "src/a.ts", 2, 2, "e".repeat(64)).line();
    const [shown] = reviewComments([{ ...comment, body: `${marker}\nI quote the marker.` }]);

    expect(shown).toMatchObject({ own: false, text: `${marker}\nI quote the marker.` });
  });
});
