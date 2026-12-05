import { Inject } from "@asenajs/ioc";
import { Harness, HarnessBase, Notebook, type PartialReason } from "@kerpetensh/harness-kit";
import { Permission } from "../../capability/Permission.ts";
import { GlobTool } from "../../tools/glob/GlobTool.ts";
import { GrepTool } from "../../tools/grep/GrepTool.ts";
import { ListDirTool } from "../../tools/list-dir/ListDirTool.ts";
import { ReadFileTool } from "../../tools/read-file/ReadFileTool.ts";
import { ReadSkillTool } from "../../tools/read-skill/ReadSkillTool.ts";
import { usageEntry } from "../harnesses-utils.ts";
import { Prompts } from "../Prompts.ts";
import type { RoleHarnessOptions } from "../types/harnesses.ts";
import { ReviewerContext } from "./ReviewerContext.ts";
import { reviewerDiffCutAt } from "./review-utils.ts";
import { reviewerFinding } from "./schemas/reviewer-output-schema.ts";
import type {
  ChangeSplit,
  ReviewerMessage,
  ReviewerRequest,
  ReviewerRun,
  ReviewerSessionRequest,
  ReviewerSessionRun,
} from "./types/review.ts";

@Harness({
  name: "reviewer",
  tools: [ListDirTool, ReadFileTool, GrepTool, GlobTool, ReadSkillTool],
  permissions: [Permission.REPO_READ, Permission.REPO_SEARCH, Permission.SKILLS_READ],
})
export class ReviewerHarness extends HarnessBase<ReviewerSessionRequest, never, RoleHarnessOptions> {
  private static readonly SKIPPED_CALL_NOTICES: Readonly<Record<PartialReason, string>> = {
    tool_call_budget: "not run: the tool call budget is used up; report your findings now",
    time_budget: "not run: the time budget is used up; report your findings now",
    model_error: "not run: the review is ending; report your findings now",
  };

  protected override readonly skippedToolCall = ReviewerHarness.SKIPPED_CALL_NOTICES;

  @Inject(Prompts)
  private readonly prompts!: Prompts;

  protected instructions(request: ReviewerSessionRequest): string {
    return this.prompts.render("reviewer", request.promptVersion, { comment_language: request.commentLanguage });
  }

  protected context(request: ReviewerSessionRequest, options: RoleHarnessOptions): string {
    return this.message({ kind: "change", change: request, split: this.split(request) }, options);
  }

  /** Reviews a change whose diff is one message: the whole diff, or the one part this session is given. */
  public async review(request: ReviewerRequest, options: RoleHarnessOptions): Promise<ReviewerRun> {
    const { patch, part, ...base } = request;
    const session = { ...base, parts: [part === undefined ? { patch } : { patch, part }] };
    const { parts: _parts, ...run } = await this.reviewParts(session, options);

    return { ...run, diffCutAt: reviewerDiffCutAt(patch) };
  }

  /**
   * Reviews a change in one session that gets the parts of its diff one after the other. `parts` of the run says how
   * each part that was given ended. A notebook that a failed model step left empty gives no result, not an empty one.
   */
  public async reviewParts(request: ReviewerSessionRequest, options: RoleHarnessOptions): Promise<ReviewerSessionRun> {
    if (request.parts.length === 0) throw new Error("a reviewer session got no part of the diff");

    const notes = new Notebook({
      entry: reviewerFinding,
      holds: "one finding you suspect, with the fields the instructions describe for a finding",
      label: (finding) => `${finding.file}:${finding.start_line}-${finding.end_line} ${finding.title}`,
    });

    const session = { ...options, nonce: options.nonce ?? crypto.randomUUID() };
    const split = this.split(request);
    const { parts, commentLanguage: _language, promptVersion: _version, ...change } = request;

    const assignments = parts.map((part, index) => ({
      text: this.message({ kind: "diff", change: { ...change, ...part }, split }, session),
      ...(split.oneSession ? { log: { part: `${index + 1}/${parts.length}` } } : {}),
    }));

    const result = await this.runWithNotes(request, { ...session, assignments }, notes);
    const findings = result.value ?? [];
    const unanswered = result.partialReason === "model_error" && findings.length === 0;
    const usage = usageEntry("reviewer", options.llm.provider, options.llm.model, result.totals);

    if (result.totals.unknownCounts > 0) {
      options.log.warn("model usage without token counts", { calls: result.totals.unknownCounts });
    }

    return {
      completed: !unanswered,
      findings,
      partialReason: result.partialReason,
      error: result.error,
      usage,
      unknownUsageCalls: result.totals.unknownCounts,
      toolCalls: result.toolCalls,
      steps: result.steps,
      promptVersion: request.promptVersion,
      compactions: result.compactions,
      parts: result.assignments.map((given) => ({
        partialReason: given.partialReason,
        findings: given.keys.flatMap((key) => notes.get(key) ?? []),
        toolCalls: given.toolCalls,
        steps: given.steps,
      })),
    };
  }

  private split(request: ReviewerSessionRequest): ChangeSplit {
    const several = request.parts.length > 1;

    return { parts: several ? request.parts.length : (request.parts[0]?.part?.count ?? 1), oneSession: several };
  }

  private message(message: ReviewerMessage, options: RoleHarnessOptions): string {
    const context = new ReviewerContext(message, options.nonce ?? crypto.randomUUID());

    for (const note of context.notes) options.log.warn("reviewer input shortened", { note });

    return context.text;
  }
}
