import type { HarnessLogFields, HarnessLogger } from "@kerpetensh/harness-kit";

/**
 * The log of one reviewer session. It adds the part label, such as `2/3`, to every line, so the lines of sessions that
 * run at the same time can be told apart.
 */
export class PartLog implements HarnessLogger {
  private readonly log: HarnessLogger;
  private readonly part: string;

  public constructor(log: HarnessLogger, number: number, count: number) {
    this.log = log;
    this.part = `${number}/${count}`;
  }

  public debug(message: string, fields?: HarnessLogFields): void {
    this.log.debug(message, { part: this.part, ...fields });
  }

  public info(message: string, fields?: HarnessLogFields): void {
    this.log.info(message, { part: this.part, ...fields });
  }

  public warn(message: string, fields?: HarnessLogFields): void {
    this.log.warn(message, { part: this.part, ...fields });
  }
}
