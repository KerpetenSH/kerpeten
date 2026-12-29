import { Inject } from "@asenajs/ioc";
import { Harness, HarnessBase, type HarnessRun, type PartialReason, RunScope, toolSpec } from "@kerpetensh/harness-kit";
import { Permission } from "../../capability/Permission.ts";
import { errorMessage } from "../../text/text-utils.ts";
import { GlobTool } from "../../tools/glob/GlobTool.ts";
import { GrepTool } from "../../tools/grep/GrepTool.ts";
import { ListDirTool } from "../../tools/list-dir/ListDirTool.ts";
import { ReadFileTool } from "../../tools/read-file/ReadFileTool.ts";
import { ReadSkillTool } from "../../tools/read-skill/ReadSkillTool.ts";
import { toolChars, usageEntry } from "../harnesses-utils.ts";
import { Prompts } from "../Prompts.ts";
import type { RoleHarnessOptions } from "../types/harnesses.ts";
import { FindingNotebook } from "./FindingNotebook.ts";
import { KnownFindings } from "./KnownFindings.ts";
import { ReviewerCheckpoint } from "./ReviewerCheckpoint.ts";
import { ReviewerContext } from "./ReviewerContext.ts";
import { ReviewerFollowUp } from "./ReviewerFollowUp.ts";
import { reviewerDiffCutAt } from "./review-utils.ts";
import type {
  ChangeSplit,
  ReviewerFinding,
  ReviewerHarnessOptions,
  ReviewerMessage,
  ReviewerPart,
  ReviewerRequest,
  ReviewerRun,
  ReviewerSessionRequest,
  ReviewerSessionRun,
} from "./types/review.ts";

@Harness({
  name: "reviewer",
  tools: [ListDirTool, ReadFileTool, GrepTool, GlobTool, ReadSkillTool],
  permissions: [Permission.REPO_READ, Permission.REPO_SEARCH, Permission.SKILLS_READ, Permission.MCP_SERVERS_READ],
})
export class ReviewerHarness extends HarnessBase<ReviewerSessionRequest, never, ReviewerHarnessOptions> {
  private static readonly SKIPPED_CALL_NOTICES: Readonly<Record<PartialReason, string>> = {
    tool_call_budget:
      "not run: the tool call budget is used up; repository tools are disabled, but write_note still works — save every remaining finding with write_note now (plain text findings are discarded), then reply Done",
    time_budget:
      "not run: the time budget is used up; repository tools are disabled, but write_note still works — save any remaining findings with write_note now, then reply Done",
    model_error: "not run: the review is ending; save any remaining findings with write_note now, then reply Done",
    cancelled: "not run: the review was cancelled; do not call more tools",
  };

  protected override readonly skippedToolCall = ReviewerHarness.SKIPPED_CALL_NOTICES;

  @Inject(Prompts)
  private readonly prompts!: Prompts;

  private cachedToolChars: number | undefined;

  protected instructions(request: ReviewerSessionRequest): string {
    const { commentLanguage, extraReview, promptVersion } = request;
    const own = this.prompts.render("reviewer", promptVersion, { comment_language: commentLanguage });

    return extraReview === undefined ? own : `${extraReview.prompt}\n\n${own}`;
  }

  protected context(request: ReviewerSessionRequest, options: RoleHarnessOptions): string {
    return this.message({ kind: "change", change: request, split: this.split(request) }, options);
  }

  /**
   * The size in characters of what a session of `request` starts with before any diff: its instructions, head
   * message, and tool schemas. The parts of a diff are sized by what this leaves of the context window.
   */
  public startChars(request: ReviewerSessionRequest): number {
    const nonce = crypto.randomUUID();
    const head = new ReviewerContext({ kind: "change", change: request, split: this.split(request) }, nonce);
    const known = new KnownFindings(request.known, nonce);
    const knownChars = toolChars(known.tools.map((tool) => toolSpec(tool)));

    return this.instructions(request).length + head.text.length + this.toolChars() + knownChars;
  }

  /** Reviews a change whose diff is one message: the whole diff, or the one part this session is given. */
  public async review(request: ReviewerRequest, options: ReviewerHarnessOptions): Promise<ReviewerRun> {
    const { patch, part, ...base } = request;
    const session = { ...base, parts: [part === undefined ? { patch } : { patch, part }] };
    const { parts: _parts, ...run } = await this.reviewParts(session, options);

    return { ...run, diffCutAt: reviewerDiffCutAt(patch, part?.cut?.limit) };
  }

  /**
   * Reviews a change in one session that gets the parts of its diff one after the other. `parts` of the run says how
   * each part that was given ended. A notebook that a failed model step left empty gives no result, not an empty one.
   */
  public async reviewParts(
    request: ReviewerSessionRequest,
    options: ReviewerHarnessOptions,
  ): Promise<ReviewerSessionRun> {
    if (request.parts.length === 0) throw new Error("a reviewer session got no part of the diff");

    const { filesRead, followUp, session: current, events, tools, ...rest } = options;
    const nonce = options.nonce ?? crypto.randomUUID();
    const known = new KnownFindings(request.known, nonce);
    const notes = new FindingNotebook(known);

    const session = {
      ...rest,
      nonce,
      tools: [...(tools ?? []), ...known.tools],
      events: [known.events, ...(events === undefined ? [] : [events].flat())],
    };

    const split = this.split(request);
    const { parts, commentLanguage: _language, promptVersion: _version, extraReview: _extra, ...change } = request;

    const assignments = parts.map((part, index) => ({
      background: this.message({ kind: "diff", change: { ...change, ...part }, split }, session),
      text: this.task(split, part.part),
      ...(split.oneSession ? { log: { part: `${part.part?.number ?? index + 1}/${split.parts}` } } : {}),
    }));

    const compaction = new ReviewerCheckpoint(
      split.oneSession,
      () => this.compacted(known, [notes], options),
      filesRead,
    );

    const ran = await this.runWithNotes(request, { ...session, assignments, compaction }, notes);
    const first = this.withUnanswered(ran, notes, options);
    let result = first;
    let refusals = notes.refusalCount;
    const live = current?.();

    if (live && followUp !== false && first.partialReason === undefined) {
      if (options.now() >= options.limits.stepDeadline) {
        options.log.warn("review follow-up incomplete", { reason: "time_budget" });
        result = { ...first, partialReason: "time_budget" };
      } else {
        const pass = new ReviewerFollowUp(options.log, session.nonce);
        const tasks = pass.tasks(request, notes.values());

        const extra = new FindingNotebook(known);

        const checkpoint = new ReviewerCheckpoint(
          split.oneSession,
          () => this.compacted(known, [notes, extra], options),
          filesRead,
        );

        try {
          const after = await this.runWithNotes(
            request,
            {
              ...session,
              llm: { provider: session.llm.provider, model: session.llm.model, start: () => live },
              limits: { ...session.limits, maxToolCalls: 0 },
              assignments: tasks.map((text) => ({ text, log: { follow_up: true } })),
              compaction: checkpoint,
            },
            extra,
          );

          result = pass.combine(first, this.withUnanswered(after, extra, options));
          refusals += extra.refusalCount;
        } catch (failure) {
          RunScope.find()?.throwFailure();

          const error = errorMessage(failure);

          options.log.warn("review follow-up failed", { error, unsaved: extra.size });
          result = { ...first, partialReason: "model_error", error };
        }
      }
    }

    const findings = result.value ?? [];
    const unanswered = first.partialReason === "model_error" && findings.length === 0;
    const followUpFailed = first.partialReason === undefined && result.partialReason !== undefined;
    const usage = usageEntry("reviewer", options.llm.provider, options.llm.model, result.totals);

    if (known.size > 0) {
      options.log.info("known findings", { files: known.size, lists_given: known.filesGiven, refused: refusals });

      if (known.omitted > 0) options.log.warn("reviewer input shortened", { known_findings_left_out: known.omitted });
    }

    if (result.totals.unknownCounts > 0) {
      options.log.warn("model usage without token counts", { calls: result.totals.unknownCounts });
    }

    const assigned = new Set(result.assignments.flatMap((given) => given.keys));
    const unassigned = notes.keys().flatMap((key) => (assigned.has(key) ? [] : (notes.get(key) ?? [])));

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
      parts: result.assignments.map((given, index) => ({
        partialReason: followUpFailed ? result.partialReason : given.partialReason,
        ...(followUpFailed ? { followUpFailed: true as const } : {}),
        findings: [
          ...given.keys.flatMap((key) => notes.get(key) ?? []),
          ...(index === result.assignments.length - 1 ? [...unassigned, ...findings.slice(notes.size)] : []),
        ],
        toolCalls: given.toolCalls + (index === parts.length - 1 ? result.toolCalls - first.toolCalls : 0),
        steps: given.steps + (index === parts.length - 1 ? result.steps - first.steps : 0),
      })),
    };
  }

  /** The findings for the checkpoint of a compaction, after which the lists of known findings count as unread. */
  private compacted(
    known: KnownFindings,
    notebooks: readonly FindingNotebook[],
    options: ReviewerHarnessOptions,
  ): string {
    for (const notes of notebooks) this.keepUnanswered(notes, options, "session compacted");

    known.forget();

    return notebooks.map((notes) => notes.list()).join("\n");
  }

  private withUnanswered(
    run: HarnessRun<ReviewerFinding[]>,
    notes: FindingNotebook,
    options: ReviewerHarnessOptions,
  ): HarnessRun<ReviewerFinding[]> {
    return this.keepUnanswered(notes, options, "session ended") === 0 ? run : { ...run, value: notes.values() };
  }

  private keepUnanswered(notes: FindingNotebook, options: ReviewerHarnessOptions, reason: string): number {
    const kept = notes.keepUnanswered();

    if (kept > 0) options.log.warn("findings kept without a look at the known findings", { findings: kept, reason });

    return kept;
  }

  private toolChars(): number {
    if (this.cachedToolChars !== undefined) return this.cachedToolChars;

    const specs = [
      ...this.spec.tools.map((tool) => toolSpec(tool)),
      ...new FindingNotebook(new KnownFindings([], "")).tools,
    ];

    this.cachedToolChars = toolChars(specs);

    return this.cachedToolChars;
  }

  private split(request: ReviewerSessionRequest): ChangeSplit {
    const first = request.parts[0]?.part;

    return {
      parts: first?.count ?? request.parts.length,
      oneSession: request.oneSession ?? request.parts.length > 1,
      ...(first === undefined ? {} : { from: first.number }),
    };
  }

  /** The line that tells the session to review the diff it was just given. */
  private task(split: ChangeSplit, part: ReviewerPart | undefined): string {
    if (split.oneSession && part !== undefined) {
      return `Review part ${part.number} of ${part.count} now: its diff is above. Write every defect you suspect into the notebook. When you are done with this part, end with a short reply without a tool call, as your instructions describe.`;
    }

    return "Review the change now: its diff is above. Write every defect you suspect into the notebook. When you are done, end with a short reply without a tool call, as your instructions describe.";
  }

  private message(message: ReviewerMessage, options: RoleHarnessOptions): string {
    const context = new ReviewerContext(message, options.nonce ?? crypto.randomUUID());

    for (const note of context.notes) options.log.warn("reviewer input shortened", { note });

    return context.text;
  }
}
