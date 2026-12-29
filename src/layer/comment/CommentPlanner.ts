import { Service } from "@asenajs/ioc";
import type { JudgedFinding } from "../../harnesses/review/types/review.ts";
import type { Priority } from "../scoring/types/scoring.ts";
import type { CommentableLines } from "./CommentableLines.ts";
import { CommentTexts } from "./CommentTexts.ts";
import { extraReviewCounts } from "./comment-utils.ts";
import type {
  CommentPlan,
  CommentPlanInput,
  ExtraReviewFacts,
  ExtraReviewReport,
  IndexedFinding,
  JudgedExtraReviews,
  JudgedPlannedExtraFinding,
  JudgedPlannedFinding,
  LineCommentResult,
  LineWriteInput,
  PlaceableFinding,
  PlacedFindings,
  PlaceRules,
  PlannedAction,
  PlannedFinding,
  RankedFinding,
  ScoredFinding,
  ShownDefect,
  WritableFinding,
} from "./types/comment.ts";
import { WrittenFindings } from "./WrittenFindings.ts";

@Service("kerpeten:comment-planner")
export class CommentPlanner {
  private static readonly PRIORITY_ORDER: Readonly<Record<Priority, number>> = { P0: 0, P1: 1, P2: 2, P3: 3 };

  public plan(input: CommentPlanInput): CommentPlan {
    const { findings, extras, lines, headSha, maxInlineComments, maxSummaryComments } = input;

    this.checkLimit("line", maxInlineComments);
    this.checkLimit("summary", maxSummaryComments);

    const texts = new CommentTexts(headSha, input.reviewed);
    const written = new WrittenFindings(input.written);

    const rules: PlaceRules = {
      place: (finding) => this.first(finding, written.has(headSha, finding), lines),
      maxInlineComments,
      maxSummaryComments,
    };

    const normal = this.placed(findings, rules);

    const extra: PlacedFindings =
      extras === undefined ? { findings: [], limited: 0 } : this.placedExtras(normal.findings, extras, rules);

    const planned = [...normal.findings, ...input.known, ...extra.findings];
    const summaryLimited = normal.limited + extra.limited;
    const reports = extras?.reviews.map((review) => review.report);

    const inline = this.ranked(planned, "inline");
    const listed = this.ranked(planned, "summary");
    const duplicate = planned.filter((finding) => finding.action === "suppressed_duplicate").length;
    const known = planned.filter((finding) => finding.action === "suppressed_known").length;

    return {
      findings: planned,
      lineComments: inline.map((finding) => texts.lineComment(finding)),
      summary: texts.summary(listed, {
        lineComments: inline.length,
        alreadyWritten: duplicate,
        known,
        unjudged: this.unjudged(planned),
        ...(summaryLimited > 0 ? { summaryLimited } : {}),
        ...(input.partialReason === undefined ? {} : { partialReason: input.partialReason }),
        ...(input.notReviewed === undefined || input.notReviewed === 0 ? {} : { notReviewed: input.notReviewed }),
        ...(input.config === undefined ? {} : { config: input.config }),
        ...(input.replay === undefined ? {} : { replay: input.replay }),
        ...(reports === undefined ? {} : { extras: this.extraFacts(planned, reports) }),
      }),
      counts: {
        inline: inline.length,
        summary: listed.length,
        duplicate,
        known,
        stored: planned.filter((finding) => finding.action === "stored").length,
      },
      ...(reports === undefined ? {} : { extraReviews: reports }),
    };
  }

  /** The findings of the extra reviews when there is no comment to plan: no limit holds, and a defect is there once. */
  public extrasWithoutComments(
    findings: readonly JudgedFinding[],
    extras: JudgedExtraReviews,
  ): readonly PlannedFinding[] {
    const rules: PlaceRules = {
      place: (finding) => (finding.action === "stored" ? "stored" : "inline"),
      maxInlineComments: Number.POSITIVE_INFINITY,
      maxSummaryComments: Number.POSITIVE_INFINITY,
    };

    return this.placedExtras(findings, extras, rules).findings;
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
        ...(input.replay === undefined ? {} : { replay: input.replay }),
        ...(plan.extraReviews === undefined ? {} : { extras: this.extraFacts(findings, plan.extraReviews) }),
      }),
      counts: {
        inline: lineComments.length,
        summary: listed.length,
        duplicate: plan.counts.duplicate,
        known: plan.counts.known,
        stored: findings.filter((finding) => finding.action === "stored").length,
      },
      ...(plan.extraReviews === undefined ? {} : { extraReviews: plan.extraReviews }),
    };
  }

  /** Without a `ref` the summary was not written and all its findings are stored. */
  public afterSummary(plan: CommentPlan, ref: string | undefined): CommentPlan {
    const listed = plan.findings.filter((finding) => finding.action === "summary").length;
    const shown = ref === undefined ? new Set<number>() : this.shown(plan);

    const findings = plan.findings.map((finding, index) => {
      if (!this.isWritable(finding) || finding.action !== "summary") return finding;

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

  /** Gives the findings of one review their places: what is over the line limit goes to the summary. */
  private placed(findings: readonly PlaceableFinding[], rules: PlaceRules): PlacedFindings {
    const first = findings.map((finding) => ({ finding, action: rules.place(finding) }));

    const overInlineLimit = new Set(
      first
        .filter((entry) => entry.action === "inline")
        .sort((one, other) => this.byRank(one.finding, other.finding))
        .slice(rules.maxInlineComments),
    );

    const afterInline = first.map((entry) =>
      this.planned(entry.finding, overInlineLimit.has(entry) ? "summary" : entry.action),
    );

    const overSummaryLimit = this.overSummaryLimit(afterInline, rules.maxSummaryComments);

    return {
      findings: afterInline.map((finding, index) =>
        overSummaryLimit.has(index) ? this.planned(finding, "stored") : finding,
      ),
      limited: overSummaryLimit.size,
    };
  }

  /**
   * Places one extra review after the other, each within limits of its own. A finding whose defect is already shown
   * by the normal review, or by an extra finding before it, is stored.
   */
  private placedExtras(
    normal: readonly (JudgedFinding | PlannedFinding)[],
    { reviews, sameDefects }: JudgedExtraReviews,
    rules: PlaceRules,
  ): PlacedFindings {
    const shown = this.shownDefects(normal, 0);
    const findings: PlannedFinding[] = [];
    let limited = 0;
    let offset = normal.length;

    for (const review of reviews) {
      const taken = new Map(shown);

      const once = review.findings.map((finding, index): PlaceableFinding => {
        if (finding.action === "stored") return finding;

        const place = offset + index;
        const group = sameDefects.find((places) => places.includes(place)) ?? [];
        const earlier = group.find((other) => other < place && taken.has(other));
        const duplicateOf = earlier === undefined ? undefined : taken.get(earlier);

        if (duplicateOf !== undefined) return { ...finding, action: "stored", duplicate_of: duplicateOf };

        taken.set(place, this.defect(finding));

        return finding;
      });

      const placed = this.placed(once, rules);

      for (const [place, defect] of this.shownDefects(placed.findings, offset)) shown.set(place, defect);

      findings.push(...placed.findings, ...review.known);
      limited += placed.limited;
      offset += review.findings.length;
    }

    return { findings, limited };
  }

  /** The findings that are on the merge request after this run, by their place in the list that starts at `offset`. */
  private shownDefects(
    findings: readonly (JudgedFinding | PlannedFinding)[],
    offset: number,
  ): Map<number, ShownDefect> {
    return new Map(
      findings.flatMap((finding, index) =>
        finding.action === "stored" || finding.action === "suppressed_known"
          ? []
          : [[offset + index, this.defect(finding)] as const],
      ),
    );
  }

  private defect(finding: PlaceableFinding | PlannedFinding): ShownDefect {
    const { file, start_line, end_line, title } = finding;

    return {
      file,
      start_line,
      end_line,
      title,
      ...("extra_review" in finding ? { extra_review: finding.extra_review } : {}),
    };
  }

  private extraFacts(
    findings: readonly PlannedFinding[],
    reports: readonly ExtraReviewReport[],
  ): readonly ExtraReviewFacts[] {
    return reports.map((report) => ({ report, counts: extraReviewCounts(findings, report.name) }));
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

  private isJudged(finding: PlannedFinding): finding is JudgedPlannedFinding | JudgedPlannedExtraFinding {
    return finding.action !== "suppressed_known";
  }

  private written(finding: PlannedFinding, result: LineCommentResult | undefined): PlannedFinding {
    if (result === undefined || !this.isWritable(finding)) return finding;

    if (result.kind === "written") return { ...finding, comment_ref: result.ref };

    return { ...finding, action: result.kind === "refused" ? "summary" : "stored" };
  }

  private unjudged(findings: readonly PlannedFinding[]): number {
    return findings.filter((finding) => "judge_error" in finding && !("extra_review" in finding)).length;
  }

  private first(finding: PlaceableFinding, written: boolean, lines: CommentableLines): PlannedAction {
    if (finding.action === "stored") return "stored";

    if (written) return "suppressed_duplicate";

    if (finding.action === "summary") return "summary";

    return lines.holds(finding.file, finding.start_line, finding.end_line) ? "inline" : "summary";
  }

  private planned(finding: PlaceableFinding | PlannedFinding, action: PlannedAction): PlannedFinding {
    return this.isWritable(finding) ? { ...finding, action } : finding;
  }

  private isWritable(finding: PlaceableFinding | PlannedFinding): finding is WritableFinding {
    return !("judge_error" in finding) && finding.action !== "suppressed_known" && finding.verdict !== "not_valid";
  }

  private ranked(findings: readonly PlannedFinding[], action: PlannedAction): IndexedFinding["finding"][] {
    return this.indexed(findings, action).map((entry) => entry.finding);
  }

  private checkLimit(kind: "line" | "summary", limit: number): void {
    if (!Number.isSafeInteger(limit) || limit < 0) {
      throw new RangeError(`not a count of ${kind} comments: ${String(limit)}`);
    }
  }

  /** The limit holds for the normal findings and for each extra review on its own. */
  private overSummaryLimit(findings: readonly PlannedFinding[], maxSummaryComments: number): Set<number> {
    const listed = new Map<string | undefined, number>();

    const over = this.indexed(findings, "summary").filter(({ finding }) => {
      const review = "extra_review" in finding ? finding.extra_review : undefined;
      const count = (listed.get(review) ?? 0) + 1;

      listed.set(review, count);

      return count > maxSummaryComments;
    });

    return new Set(over.map((entry) => entry.index));
  }

  /** Extra findings have no score: they come after the normal ones and keep the order they are given in. */
  private byRank(first: PlaceableFinding | RankedFinding, second: PlaceableFinding | RankedFinding): number {
    if ("extra_review" in first || "extra_review" in second) {
      return Number("extra_review" in first) - Number("extra_review" in second);
    }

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

  private score(finding: ScoredFinding): number {
    return "judge_error" in finding ? 0 : finding.score;
  }

  private priorityRank(finding: ScoredFinding): number {
    return "judge_error" in finding ? 4 : CommentPlanner.PRIORITY_ORDER[finding.priority];
  }

  private order(first: string, second: string): number {
    if (first === second) return 0;

    return first < second ? -1 : 1;
  }
}
