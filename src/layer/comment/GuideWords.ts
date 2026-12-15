import type { GuideWordSet } from "./types/comment.ts";

/** The fixed texts of the guide comment, English in every comment language. */
export class GuideWords {
  public static readonly ENGLISH: GuideWordSet = {
    heading: "## Kerpeten review guide",
    flow: "**Flow of the change**",
    files: "**Files:**",
    check: "**Check:**",
    findings: "**Findings of the review here:**",
    mechanical: "### Not needing a read",
    mechanicalNote: "The review left these changed files out by its rules, so they are in no stop:",
    notReviewed: "### ⚠️ Not reviewed whole",
    notReviewedNote: "The review did not read these changed files whole, so findings in them may be missing:",
    otherFindings: "### Findings outside the stops",
    blindSpot:
      "<sub>The guide shows where to look and what to check. It never says a file is safe: a file without findings is only a file in which the review found nothing.</sub>",
    stages: { new: "🆕 new", changed: "✏️ changed", untouched: "▫️ untouched" },
    depths: { careful: "🔍 read carefully", normal: "👀 read normally", skim: "💨 skim" },
    describes: (commit) =>
      `This guide describes commit ${commit}. Commits after it are not in it; the next review of the whole change writes it again.`,
    more: (count) => `and ${count} more`,
    stopsOmitted: (count) =>
      `Stops not shown here, because the comment would be too long: ${count}. The output of the review run lists them.`,
  };
}
