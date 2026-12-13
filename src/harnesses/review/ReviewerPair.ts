import { UsageTally } from "@kerpetensh/harness-kit";
import type { DiscussedFinding, ReviewedParts, ReviewerSlot, ReviewerStageOptions } from "./types/review.ts";

export class ReviewerPair {
  public constructor(private readonly options: ReviewerStageOptions) {}

  public async review(
    run: (
      options: ReviewerStageOptions,
      promptVersion?: string,
      titles?: readonly DiscussedFinding[],
    ) => Promise<ReviewedParts>,
  ): Promise<ReviewedParts> {
    const first = await run(this.settings(1));
    const alternate = this.options.secondReviewer;

    const titles = alternate?.includeTitles
      ? first.slots.flatMap(({ part }) => part.findings.map(({ file, title }) => ({ file, title })))
      : undefined;

    const second = await run(this.settings(2), alternate?.promptVersion, titles);

    const slots = first.slots.map((slot, index) => {
      const other = second.slots[index];

      if (!other || other.part.number !== slot.part.number) throw new Error("Astra reviewers received different parts");

      return this.combine(slot, other);
    });

    this.options.log.info("astra pair ended", {
      first_findings: first.slots.reduce((sum, slot) => sum + slot.part.findings.length, 0),
      second_findings: second.slots.reduce((sum, slot) => sum + slot.part.findings.length, 0),
      candidates: slots.reduce((sum, slot) => sum + slot.part.findings.length, 0),
    });

    return {
      slots,
      ...(alternate === undefined
        ? { usage: new UsageTally([...first.usage.calls, ...second.usage.calls]) }
        : { usage: first.usage, secondUsage: second.usage }),
      compactions: first.compactions + second.compactions,
    };
  }

  private settings(reviewer: number): ReviewerStageOptions {
    const { log, secondReviewer } = this.options;
    const alternate = reviewer === 2 ? secondReviewer : undefined;

    return {
      ...this.options,
      ...(alternate === undefined ? {} : { llm: alternate.llm, contextWindow: alternate.contextWindow }),
      ...(reviewer === 1 && secondReviewer ? {} : { followUp: "hunks" }),
      log: {
        debug: (message, fields) => log.debug(message, { reviewer, ...fields }),
        info: (message, fields) => log.info(message, { reviewer, ...fields }),
        warn: (message, fields) => log.warn(message, { reviewer, ...fields }),
      },
    };
  }

  private combine(first: ReviewerSlot, second: ReviewerSlot): ReviewerSlot {
    const completed = first.completed || second.completed;
    const partialReason = first.partialReason ?? second.partialReason;
    const a = first.part;
    const b = second.part;
    const seen = new Set(a.findings.map((finding) => JSON.stringify(finding)));
    const additions = b.findings.filter((finding) => !seen.has(JSON.stringify(finding)));

    const notReviewed = first.notReviewed.filter((file) =>
      second.notReviewed.some((other) => file.path === other.path),
    );

    const covered = a.status === "reviewed" ? a : b;
    const incomplete = partialReason !== undefined || notReviewed.length > 0;

    return {
      completed,
      partialReason,
      error: completed ? undefined : (first.error ?? second.error),
      notReviewed,
      part: {
        ...covered,
        ...(completed && incomplete ? { status: "partial", reason: partialReason ?? "diff_unread" } : {}),
        findings: [...a.findings, ...additions],
        toolCalls: a.toolCalls + b.toolCalls,
        steps: a.steps + b.steps,
      },
    };
  }
}
