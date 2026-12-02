import { describe, expect, test } from "bun:test";
import { CommentMarker } from "../../../src/layer/comment/CommentMarker.ts";
import { findingCommentMarker } from "../../../src/layer/comment/comment-utils.ts";
import type { SummaryMark, WrittenComment, WrittenSummary } from "../../../src/layer/comment/types/comment.ts";
import { summaryComments } from "../../../src/workflow/review/review-utils.ts";

const HEAD = "a".repeat(40);

const SUMMARY: SummaryMark = { kind: "summary", version: CommentMarker.VERSION, headSha: HEAD };

const FINDING = findingCommentMarker(HEAD, "src/a.ts", 2, 2).mark;

/** A comment of Kerpeten of `kind` with the ref `ref` that ends with the summary's marker. */
function marked(kind: WrittenComment["kind"], ref: string): WrittenSummary {
  return { kind, mark: SUMMARY, ref, author: "ada" };
}

describe("the summary comments of a merge request", () => {
  test("on GitHub a comment of the conversation with the summary's marker counts; a review body and a line comment with it do not", () => {
    const conversation = marked("general", "github:issue_comment/77");

    expect(
      summaryComments([
        marked("general", "github:review/70"),
        marked("line", "github:review_comment/71"),
        conversation,
      ]),
    ).toEqual([conversation]);
  });

  test("on GitLab a general note with the summary's marker counts; a note in the diff with it does not", () => {
    const general = marked("general", "gitlab:note/301");
    const second = marked("general", "gitlab:note/305");

    expect(summaryComments([marked("line", "gitlab:note/300"), general, second])).toEqual([general, second]);
  });

  test("a comment with the marker of a finding is no summary comment, wherever it is", () => {
    const findings: WrittenComment[] = [
      { kind: "general", mark: FINDING, ref: "gitlab:note/301", author: "ada" },
      { kind: "general", mark: FINDING, ref: "github:issue_comment/77", author: "ada" },
      { kind: "line", mark: FINDING, ref: "gitlab:note/302", author: "ada" },
    ];

    expect(summaryComments(findings)).toEqual([]);
  });
});
