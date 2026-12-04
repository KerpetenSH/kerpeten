import { Service } from "@asenajs/ioc";
import type { JudgedFinding } from "../../harnesses/review/types/review.ts";
import type { CommentableLines } from "./CommentableLines.ts";
import { CommentTexts } from "./CommentTexts.ts";
import type {
  CommentPlan,
  CommentPlanInput,
  LineCommentResult,
  LineWriteInput,
  PlannedAction,
  PlannedFinding,
  RankedFinding,
} from "./types/comment.ts";
import { WrittenFindings } from "./WrittenFindings.ts";

/**
 * Decides what a review writes to its merge request: one action for each judged finding and the texts of the line
 * comments and the summary comment. It writes nothing itself.
 */
@Service("kerpeten:comment-planner")
export class CommentPlanner {
  public plan(input: CommentPlanInput): CommentPlan {
    const { findings, lines, headSha, maxInlineComments } = input;

    if (!Number.isSafeInteger(maxInlineComments) || maxInlineComments < 0) {
      throw new RangeError(`not a count of line comments: ${String(maxInlineComments)}`);
    }

    const texts = new CommentTexts(headSha, input.reviewed);
    const written = new WrittenFindings(input.written);

    const first = findings.map((finding) => ({
      finding,
      action: this.first(finding, written.has(headSha, finding), lines),
    }));

    const overLimit = new Set(
      first
        .filter((entry) => entry.action === "inline")
        .sort((one, other) => this.byRank(one.finding, other.finding))
        .slice(maxInlineComments),
    );

    const planned = first.map((entry) => this.planned(entry.finding, overLimit.has(entry) ? "summary" : entry.action));

    const inline = this.ranked(planned, "inline");
    const listed = this.ranked(planned, "summary");
    const duplicate = planned.filter((finding) => finding.action === "suppressed_duplicate").length;

    return {
      findings: planned,
      lineComments: inline.map((finding) => texts.lineComment(finding)),
      summary: texts.summary(listed, {
        lineComments: inline.length,
        alreadyWritten: duplicate,
        unjudged: this.unjudged(planned),
        ...(input.partialReason === undefined ? {} : { partialReason: input.partialReason }),
        ...(input.notReviewed === undefined || input.notReviewed === 0 ? {} : { notReviewed: input.notReviewed }),
        ...(input.config === undefined ? {} : { config: input.config }),
      }),
      counts: {
        inline: inline.length,
        summary: listed.length,
        duplicate,
        stored: planned.filter((finding) => finding.action === "stored").length,
      },
    };
  }

  /**
   * The plan after its line comments were given to the platform, with one result for each line comment in the plan's
   * order.
   */
  public afterLineComments(input: LineWriteInput): CommentPlan {
    const { plan, results } = input;

    const inline = plan.findings
      .map((finding, index) => ({ finding, index }))
      .filter((entry) => entry.finding.action === "inline")
      .sort((one, other) => this.byRank(one.finding, other.finding));

    if (results.length !== plan.lineComments.length || inline.length !== plan.lineComments.length) {
      throw new RangeError(
        `a plan of ${plan.lineComments.length} line comments got ${results.length} results for ${inline.length} findings on lines`,
      );
    }

    for (const [rank, { finding }] of inline.entries()) {
      const comment = plan.lineComments[rank];

      if (
        comment?.file !== finding.file ||
        comment.startLine !== finding.start_line ||
        comment.endLine !== finding.end_line
      ) {
        throw new RangeError(`line comment ${rank + 1} of the plan is not the one of its finding`);
      }
    }

    const result = new Map(inline.map((entry, rank) => [entry.index, results[rank]]));
    const findings = plan.findings.map((finding, index) => this.written(finding, result.get(index)));
    const listed = this.ranked(findings, "summary");

    const lineComments = plan.lineComments.flatMap((comment, index) => {
      const written = results[index];

      return written?.kind === "written" ? [{ ...comment, ref: written.ref }] : [];
    });

    const texts = new CommentTexts(input.headSha, input.reviewed);

    return {
      findings,
      lineComments,
      summary: texts.summary(listed, {
        lineComments: lineComments.length,
        alreadyWritten: plan.counts.duplicate,
        unwritten: results.filter((written) => written.kind === "failed").length,
        unjudged: this.unjudged(findings),
        ...(input.partialReason === undefined ? {} : { partialReason: input.partialReason }),
        ...(input.notReviewed === undefined || input.notReviewed === 0 ? {} : { notReviewed: input.notReviewed }),
        ...(input.config === undefined ? {} : { config: input.config }),
      }),
      counts: {
        inline: lineComments.length,
        summary: listed.length,
        duplicate: plan.counts.duplicate,
        stored: findings.filter((finding) => finding.action === "stored").length,
      },
    };
  }

  /**
   * The plan after its summary comment was given to the platform; without a `ref` the summary was not written and all
   * its findings are stored.
   */
  public afterSummary(plan: CommentPlan, ref: string | undefined): CommentPlan {
    const listed = plan.findings.filter((finding) => finding.action === "summary").length;
    const shown = ref === undefined ? new Set<number>() : this.shown(plan);

    const findings = plan.findings.map((finding, index) => {
      if ("judge_error" in finding || finding.action !== "summary") return finding;

      return ref !== undefined && shown.has(index) ? { ...finding, comment_ref: ref } : this.planned(finding, "stored");
    });

    return {
      ...plan,
      findings,
      summary: ref === undefined ? plan.summary : { ...plan.summary, ref },
      counts: { ...plan.counts, summary: shown.size, stored: plan.counts.stored + listed - shown.size },
    };
  }

  /** For each finding of `plan`, in the plan's order, whether the plan writes its text. */
  public writes(plan: CommentPlan): boolean[] {
    const shown = this.shown(plan);

    return plan.findings.map((finding, index) => finding.action === "inline" || shown.has(index));
  }

  private shown(plan: CommentPlan): Set<number> {
    const listed = plan.findings
      .map((finding, index) => ({ finding, index }))
      .filter((entry) => entry.finding.action === "summary")
      .sort((one, other) => this.byRank(one.finding, other.finding));

    return new Set(listed.slice(0, listed.length - plan.summary.omitted).map((entry) => entry.index));
  }

  private written(finding: PlannedFinding, result: LineCommentResult | undefined): PlannedFinding {
    if (result === undefined || "judge_error" in finding) return finding;

    if (result.kind === "written") return { ...finding, comment_ref: result.ref };

    return { ...finding, action: result.kind === "refused" ? "summary" : "stored" };
  }

  private unjudged(findings: readonly PlannedFinding[]): number {
    return findings.filter((finding) => "judge_error" in finding).length;
  }

  private first(finding: JudgedFinding, written: boolean, lines: CommentableLines): PlannedAction {
    if (finding.action === "stored") return "stored";

    if (written) return "suppressed_duplicate";

    if (finding.action === "summary") return "summary";

    return lines.holds(finding.file, finding.start_line, finding.end_line) ? "inline" : "summary";
  }

  private planned(finding: JudgedFinding | PlannedFinding, action: PlannedAction): PlannedFinding {
    return "judge_error" in finding ? finding : { ...finding, action };
  }

  private ranked(findings: readonly PlannedFinding[], action: PlannedAction): PlannedFinding[] {
    return findings.filter((finding) => finding.action === action).sort((first, second) => this.byRank(first, second));
  }

  private byRank(first: RankedFinding, second: RankedFinding): number {
    return (
      this.score(second) - this.score(first) ||
      this.order(first.file, second.file) ||
      first.start_line - second.start_line ||
      this.order(first.title, second.title) ||
      first.end_line - second.end_line ||
      this.order(first.body, second.body) ||
      this.order(first.fix, second.fix) ||
      this.order(first.category, second.category)
    );
  }

  private score(finding: RankedFinding): number {
    return "judge_error" in finding ? 0 : finding.score;
  }

  private order(first: string, second: string): number {
    if (first === second) return 0;

    return first < second ? -1 : 1;
  }
}
