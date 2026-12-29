import type { HarnessLogFields, HarnessLogger } from "@kerpetensh/harness-kit";

export class FindingLog implements HarnessLogger {
  private readonly log: HarnessLogger;
  private readonly place: HarnessLogFields;

  public constructor(log: HarnessLogger, finding: number, extraReview?: string) {
    this.log = log;
    this.place = { finding, ...(extraReview === undefined ? {} : { extra_review: extraReview }) };
  }

  public debug(message: string, fields?: HarnessLogFields): void {
    this.log.debug(message, { ...this.place, ...fields });
  }

  public info(message: string, fields?: HarnessLogFields): void {
    this.log.info(message, { ...this.place, ...fields });
  }

  public warn(message: string, fields?: HarnessLogFields): void {
    this.log.warn(message, { ...this.place, ...fields });
  }
}
