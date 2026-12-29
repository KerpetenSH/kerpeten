import { Inject, Service } from "@asenajs/ioc";
import { ExitCode, type KitInstances, KitNames, type StepContext } from "@kerpetensh/harness-kit";
import { platformWords } from "../../../capability/platform/platform-utils.ts";
import type { CommentPlan, PlannedFinding } from "../../../layer/comment/types/comment.ts";
import { terminalLine, terminalLines } from "../../../text/text-utils.ts";
import type { ReplayPrintNeeds } from "../types/replay.ts";

@Service()
export class ReplayPrintStep {
  private static readonly SHOWN: Readonly<Partial<Record<PlannedFinding["action"], string>>> = {
    inline: "line comment",
    summary: "in the summary",
    suppressed_duplicate: "already written",
  };

  @Inject(KitNames.IO)
  private readonly io!: KitInstances[KitNames.IO];

  public execute({ record, plan, mergeRequest, write }: ReplayPrintNeeds, context: StepContext) {
    const { inline, summary, duplicate, known, stored } = plan.counts;
    const { noun } = platformWords(mergeRequest.kind);
    const what = write === undefined ? "replay, nothing written (dry run)" : "replay";

    this.io.out(`${what}: run ${record.run_id} of commit ${record.head_sha} on ${noun} ${mergeRequest.number}`);

    this.io.out(
      `comments: ${inline} line comments, ${summary} in the summary, ${duplicate} already written, ${known} known from a thumbs-down, ${stored} stored`,
    );

    for (const finding of plan.findings) {
      const shown = ReplayPrintStep.SHOWN[finding.action];

      if (shown === undefined) continue;

      this.io.out(`- ${terminalLine(finding.file)}:${finding.start_line} ${terminalLine(finding.title)} (${shown})`);
    }

    if (write === undefined) this.preview(plan);

    if (plan.summary.omitted > 0) {
      context.command.report(`${plan.summary.omitted} findings do not fit into the summary comment and are left out`);
    }

    const failures = write?.failures ?? [];

    for (const failure of failures) context.command.report(failure);

    return { code: failures.length === 0 ? ExitCode.OK : ExitCode.FAILED };
  }

  private preview(plan: CommentPlan): void {
    for (const { file, startLine, body } of plan.lineComments) {
      this.shown(`line comment on ${terminalLine(file)}:${startLine}`, body);
    }

    this.shown("summary comment", plan.summary.body);
  }

  private shown(title: string, body: string): void {
    this.io.out("");
    this.io.out(`${title}:`);

    for (const line of terminalLines(body)) this.io.out(`  ${line}`);
  }
}
