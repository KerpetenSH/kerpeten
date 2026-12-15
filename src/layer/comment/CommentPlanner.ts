import { Service } from "@asenajs/ioc";
import type { JudgedFinding } from "../../harnesses/review/types/review.ts";
import type { Priority } from "../scoring/types/scoring.ts";
import type { CommentableLines } from "./CommentableLines.ts";
import { CommentTexts } from "./CommentTexts.ts";
import type {
  CommentPlan,
  CommentPlanInput,
  IndexedFinding,
  JudgedPlannedFinding,
  LineCommentResult,
  LineWriteInput,
  PlannedAction,
  PlannedFinding,
  RankedFinding,
} from "./types/comment.ts";
import { WrittenFindings } from "./WrittenFindings.ts";

@Service("kerpeten:comment-planner")
export class CommentPlanner {
  private static readonly PRIORITY_ORDER: Readonly<Record<Priority, number>> = { P0: 0, P1: 1, P2: 2, P3: 3 };

  public plan(input: CommentPlanInput): CommentPlan {
    const { findings, lines, headSha, maxInlineComments, maxSummaryComments } = input;

    this.checkLimit("line", maxInlineComments);
    this.checkLimit("summary", maxSummaryComments);

    const texts = new CommentTexts(headSha, input.reviewed);
    const written = new WrittenFindings(input.written);

    const first = findings.map((finding) => ({
      finding,
      action: this.first(finding, written.has(headSha, finding), lines),
    }));

    const overInlineLimit = new Set(
      first
        .filter((entry) => entry.action === "inline")
        .sort((one, other) => this.byRank(one.finding, other.finding))
        .slice(maxInlineComments),
    );

    const afterInline = first.map((entry) =>
      this.planned(entry.finding, overInlineLimit.has(entry) ? "summary" : entry.action),
    );

    const overSummaryLimit = this.overSummaryLimit(afterInline, maxSummaryComments);

    const planned = [
      ...afterInline.map((finding, index) => (overSummaryLimit.has(index) ? this.planned(finding, "stored") : finding)),
      ...input.known,
    ];

    const inline = this.ranked(planned, "inline");
    const listed = this.ranked(planned, "summary");
    const duplicate = planned.filter((finding) => finding.action === "suppressed_duplicate").length;
    const known = input.known.length;

    return {
      findings: planned,
      lineComments: inline.map((finding) => texts.lineComment(finding)),
      summary: texts.summary(listed, {
        lineComments: inline.length,
        alreadyWritten: duplicate,
        known,
        unjudged: this.unjudged(planned),
        ...(overSummaryLimit.size > 0 ? { summaryLimited: overSummaryLimit.size } : {}),
        ...(input.partialReason === undefined ? {} : { partialReason: input.partialReason }),
        ...(input.notReviewed === undefined || input.notReviewed === 0 ? {} : { notReviewed: input.notReviewed }),
        ...(input.config === undefined ? {} : { config: input.config }),
      }),
      counts: {
        inline: inline.length,
        summary: listed.length,
        duplicate,
        known,
        stored: planned.filter((finding) => finding.action === "stored").length,
      },
    };
  }

  /**
   * The plan after its line comments were given to the platform, with one result for each line comment in the plan's
   * order.
   */
  public afterLineComments(input: LineWriteInput): CommentPlan {
    const { plan, results, maxSummaryComments } = input;

    if (maxSummaryComments !== undefined) this.checkLimit("summary", maxSummaryComments);

    const inline = this.indexed(plan.findings, "inline");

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
    const updated = plan.findings.map((finding, index) => this.written(finding, result.get(index)));

    const overSummaryLimit =
      maxSummaryComments === undefined ? new Set<number>() : this.overSummaryLimit(updated, maxSummaryComments);

    const findings = updated.map((finding, index) =>
      overSummaryLimit.has(index) ? this.planned(finding, "stored") : finding,
    );

    const listed = this.ranked(findings, "summary");
    const summaryLimited = (plan.summary.limited ?? 0) + overSummaryLimit.size;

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
        known: plan.counts.known,
        unwritten: results.filter((written) => written.kind === "failed").length,
        unjudged: this.unjudged(findings),
        ...(summaryLimited > 0 ? { summaryLimited } : {}),
        ...(input.partialReason === undefined ? {} : { partialReason: input.partialReason }),
        ...(input.notReviewed === undefined || input.notReviewed === 0 ? {} : { notReviewed: input.notReviewed }),
        ...(input.config === undefined ? {} : { config: input.config }),
      }),
      counts: {
        inline: lineComments.length,
        summary: listed.length,
        duplicate: plan.counts.duplicate,
        known: plan.counts.known,
        stored: findings.filter((finding) => finding.action === "stored").length,
      },
    };
  }

  /** Without a `ref` the summary was not written and all its findings are stored. */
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

  public writes(plan: CommentPlan): boolean[] {
    const shown = this.shown(plan);

    return plan.findings.map((finding, index) => finding.action === "inline" || shown.has(index));
  }

  private shown(plan: CommentPlan): Set<number> {
    const listed = this.indexed(plan.findings, "summary");

    return new Set(listed.slice(0, listed.length - plan.summary.omitted).map((entry) => entry.index));
  }

  /** The findings of `action` with their place in `findings`, best first. */
  private indexed(findings: readonly PlannedFinding[], action: PlannedAction): IndexedFinding[] {
    return findings
      .flatMap((finding, index) => (this.isJudged(finding) && finding.action === action ? [{ finding, index }] : []))
      .sort((one, other) => this.byRank(one.finding, other.finding));
  }

  private isJudged(finding: PlannedFinding): finding is JudgedPlannedFinding {
    return finding.action !== "suppressed_known";
  }

  private written(finding: PlannedFinding, result: LineCommentResult | undefined): PlannedFinding {
    if (result === undefined || "judge_error" in finding || !this.isJudged(finding)) return finding;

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
    return "judge_error" in finding || finding.action === "suppressed_known" ? finding : { ...finding, action };
  }

  private ranked(findings: readonly PlannedFinding[], action: PlannedAction): JudgedPlannedFinding[] {
    return this.indexed(findings, action).map((entry) => entry.finding);
  }

  private checkLimit(kind: "line" | "summary", limit: number): void {
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw new RangeError(`not a count of ${kind} comments: ${String(limit)}`);
    }
  }

  private overSummaryLimit(findings: readonly PlannedFinding[], maxSummaryComments: number): Set<number> {
    return new Set(
      this.indexed(findings, "summary")
        .slice(maxSummaryComments)
        .map((entry) => entry.index),
    );
  }

  private byRank(first: RankedFinding, second: RankedFinding): number {
    return (
      this.score(second) - this.score(first) ||
      this.priorityRank(first) - this.priorityRank(second) ||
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

  private priorityRank(finding: RankedFinding): number {
    return "judge_error" in finding ? 4 : CommentPlanner.PRIORITY_ORDER[finding.priority];
  }

  private order(first: string, second: string): number {
    if (first === second) return 0;

    return first < second ? -1 : 1;
  }
}
