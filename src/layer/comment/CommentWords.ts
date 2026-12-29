import type { CommentWordSet } from "./types/comment.ts";

/** The fixed texts of a comment, English in every comment language. */
export class CommentWords {
  public static readonly ENGLISH: CommentWordSet = {
    heading: "## Kerpeten review",
    fix: "**🔧 Fix**",
    openQuestion: "❓ **Open question:**",
    thumbsDown: "👎 If you do not want this finding again, react with 👎; you can reply with the reason.",
    nothing: "The review found nothing to report.",
    untitled: "(no title)",
    cut: "_This text was cut: it is too long for one comment._",
    extraOutcomes: {
      inline: (count) => (count === 1 ? "1 line comment" : `${count} line comments`),
      summary: (count) => `${count} in this summary`,
      already_written: (count) => `${count} that already had a line comment`,
      known: (count) => `${count} left out because an earlier line comment has a 👎`,
      same_defect: (count) => `${count} left out because another finding names the same defect`,
      not_valid: (count) => `${count} checked and left out as not valid`,
      unjudged: (count) => `${count} that could not be checked`,
      not_written: (count) => `${count} not written`,
    },
    extraNothing: "found nothing to report",
    extraReview: (name, outcome) => `Extra review ${name}: ${outcome}.`,
    extraFailed: (name, reason) =>
      `⚠️ **Partial review:** the extra review ${name} failed (${reason}), so its findings are missing.`,
    extraPartial: (name, reason) =>
      `⚠️ **Partial review:** the extra review ${name} was not complete (${reason}), so it may have missed findings.`,
    extraUnjudged: (name, count, reason) =>
      `⚠️ **Partial review:** findings of the extra review ${name} that could not be checked, so they are not written here: ${count} (${reason}). The output of the review run lists them.`,
    reviewed: (commit, lineComments, alreadyWritten, known) =>
      `Reviewed commit ${commit}. Line comments in this run: ${lineComments}.${
        alreadyWritten > 0 ? ` Findings that already had a line comment: ${alreadyWritten}.` : ""
      }${known > 0 ? ` Findings left out because their earlier line comment has a 👎: ${known}.` : ""}`,
    since: (commit) => `Reviewed only the commits after ${commit}. Earlier findings are not listed again.`,
    unwritten: (count) =>
      `⚠️ Findings whose comment may be missing here, because writing it failed: ${count}. The output of the review run lists them.`,
    unjudged: (count) =>
      `⚠️ Findings that could not be checked, so they are not written here: ${count}. The output of the review run lists them.`,
    partial: (reason) => `⚠️ **Partial review:** the review stopped early (${reason}), so it may have missed findings.`,
    notReviewed: (count) =>
      `⚠️ **Partial review:** changed files that were not reviewed: ${count}, so findings may be missing. The output of the review run lists them.`,
    configNotInForce: (commit) =>
      `⚠️ This change edits \`.kerpeten.yml\`. Its settings are not in force: the review used the file of the base commit ${commit}.`,
    configFromChange: (commit) =>
      `⚠️ The base commit ${commit} has no usable \`.kerpeten.yml\`, so the review used the file of this change.`,
    replayed: ({ runId, finishedAt, mergeRequest }) =>
      `↩️ This is a replay of run ${runId}, which reviewed ${mergeRequest} on ${finishedAt.slice(0, 10)}. No model was called.`,
    omitted: (count) => `Findings not shown here, because the comment would be too long: ${count}.`,
    summaryLimited: (count) => `Findings left out of the summary by the summary comment limit: ${count}.`,
  };
}
