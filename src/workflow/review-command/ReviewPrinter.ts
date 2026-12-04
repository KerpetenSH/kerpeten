import { Inject, Service } from "@asenajs/ioc";
import { type KitInstances, KitNames, type SkillUse, type SkippedSkill } from "@kerpetensh/harness-kit";
import type { CiMergeRequestNumber } from "../../capability/ci/types/ci.ts";
import { ConfigLoader } from "../../capability/config/ConfigLoader.ts";
import { platformWords } from "../../capability/platform/platform-utils.ts";
import { CandidateFilter } from "../../harnesses/review/CandidateFilter.ts";
import type { JudgeLabelFields, NotReviewedFile, ReviewPart } from "../../harnesses/review/types/review.ts";
import type { UsageEntry } from "../../harnesses/types/harnesses.ts";
import type { SkippedFile } from "../../layer/change/types/change.ts";
import type { CommentPlan, PlannedFinding } from "../../layer/comment/types/comment.ts";
import { safeJson, terminalLine } from "../../text/text-utils.ts";
import type {
  ConfigSource,
  FullFallbackReason,
  ReviewedMergeRequest,
  ReviewResult,
  ReviewScope,
  SkillReport,
} from "../review/types/review-workflow.ts";
import type {
  CommentPlanJson,
  ConfigJson,
  MergeRequestJson,
  NotReviewedFileJson,
  ReviewJson,
  ReviewPartJson,
  ReviewScopeJson,
  SkillJson,
  SkippedFileJson,
} from "./types/review-command.ts";

/**
 * Prints the result of a review on stdout, as text or as JSON. A review of a merge request also shows its comment
 * plan: one line of counts in the text, and in the JSON the texts of the line comments and of the summary comment.
 * When the number of the merge request came from the CI environment and not from `--mr`, the `merge request:` line of
 * the text ends with the variable it came from.
 *
 * Every judged finding shows the facts the judge marked first and then what the scorer derived from them: in the text
 * as `verdict`, `impact`, `trigger`, `fix_effort` and `origin`, followed by `priority`, `score` and `action`, and in
 * the JSON under the same names. The sentences the judge gave beside a fact, `trigger_condition`, `open_question` and
 * `origin_evidence`, are there when the judge gave them: in the text each on its own line after the rationale.
 *
 * `verdict` is the verdict that counted, which the score and the action came from. When the judge said another, the
 * text says so in brackets after it, and the JSON has the judge's own as `judge_verdict` after `verdict`.
 *
 * A review that wrote its comments shows the plan as it was carried out. Every finding shows its action and, when a
 * comment stands for it, the ref of that comment as `comment_ref`: its own line comment for `inline`, the summary
 * comment for `summary`. The text has one more line, which counts the written line comments and names the summary
 * comment; the JSON gives the written line comments and the summary comment their `comment_ref` too.
 *
 * The `review:` line shows the commits that were reviewed: from the base of the change, or from the last reviewed
 * commit when the review was incremental, to the head commit. A review of a merge request has a `scope:` line after
 * it, which says whether the review covered the whole change or only the commits after the last reviewed one, why a
 * review that could have been incremental covered the whole change, and when nothing was new. The JSON says the same
 * with `review_scope`, `reviewed_from_sha` and `full_fallback_reason`, for every review.
 *
 * A review whose diff was split into groups shows its parts, one reviewer session each: in the text a `parts:` line
 * and for each part its number, its kind, its count of files, the cut of its diff, how its session ended and its files
 * on indented lines, when there is more than one part or a part whose diff was cut at the reviewer's input limit; in
 * the JSON `parts`, always, with each part's files, `fit`, `status`, `reason`, `diff_cut_at` and count of findings.
 * The changed files the review did not review, because their session failed, stopped early or did not start, or
 * because the part of a diff past the input limit was left unread, are listed with their part and the reason: in the
 * text after a `review: PARTIAL, not reviewed files:` line, and in the JSON as `not_reviewed_files`, which is always
 * there. Such a run is partial and does not move the last reviewed commit.
 *
 * The changed files the review skipped as mechanical are shown with their rule, so no file is left out without a
 * trace: in the text as a count after the `review:` and `scope:` lines and one indented line for each file, when
 * there is one, and in the JSON as `skipped_files`, which is always there. The `review:` line counts the files that
 * were reviewed. Both are of the commits the `review:` line names: an incremental review counts and lists the files
 * the commits after the last reviewed one changed.
 *
 * A review that listed a skill or left one out shows its skills: in the text one `skills:` line after the skipped
 * files, which names each skill by its id and says whether a model read it or why it was closed, and after it a count
 * of the skills that were left out and one indented line for each with its reason, and the same for each source
 * that could not list its skills; in the JSON `skills`, `skipped_skills` and `unlisted_skill_sources`. A review
 * without any has neither the lines nor the keys.
 */
@Service("kerpeten:review-printer")
export class ReviewPrinter {
  private static readonly SHORT_COMMIT = 12;

  private static readonly FALLBACKS: Readonly<Record<FullFallbackReason, string>> = {
    account_unknown: "the account that runs the review could not be read",
    other_account: "the summary comment that is there was written by another account",
    not_whole: "the last review was not whole",
    commit_missing: "the last reviewed commit is not in this repository, and nothing is fetched",
    not_ancestor: "the last reviewed commit is no longer part of the branch",
    base_moved: "the base branch was merged into the branch since the last review",
  };

  @Inject(KitNames.IO)
  private readonly io!: KitInstances[KitNames.IO];

  public print(result: ReviewResult, json: boolean, config: ConfigSource, ciMergeRequest?: CiMergeRequestNumber): void {
    if (!json) {
      this.printText(result, ciMergeRequest);

      return;
    }

    const output: ReviewJson = {
      ...(result.mergeRequest === undefined ? {} : { merge_request: this.mergeRequestFields(result.mergeRequest) }),
      config: this.configFields(config),
      ...this.scopeFields(result.scope),
      parts: result.parts.map((part) => this.partFields(part)),
      not_reviewed_files: result.notReviewed.map((file) => this.notReviewedFields(file)),
      skipped_files: result.skippedFiles.map((file) => this.skippedFileFields(file)),
      ...(result.skills === undefined ? {} : this.skillFields(result.skills)),
      findings: result.findings.map((finding) => this.outputFields(finding)),
      ...(result.commentPlan === undefined ? {} : { comment_plan: this.commentPlanFields(result.commentPlan) }),
      usage: result.usage,
    };

    this.io.out(safeJson(output));
  }

  private outputFields(finding: PlannedFinding): PlannedFinding {
    const { file, start_line, end_line, category, title, body, fix, evidence } = finding;
    const reviewer = { file, start_line, end_line, category, title, body, fix, evidence };

    if ("judge_error" in finding) return { ...reviewer, judge_error: finding.judge_error, action: finding.action };

    const { verdict, impact, trigger, fix_effort, origin, rationale, priority, score, action, comment_ref } = finding;
    const { judge_verdict, trigger_condition, open_question, origin_evidence } = finding;

    const judged = {
      ...reviewer,
      verdict,
      ...(judge_verdict === undefined ? {} : { judge_verdict }),
      impact,
      trigger,
      fix_effort,
      origin,
      ...(trigger_condition === undefined ? {} : { trigger_condition }),
      ...(open_question === undefined ? {} : { open_question }),
      ...(origin_evidence === undefined ? {} : { origin_evidence }),
      rationale,
      priority,
      score,
      action,
    };

    return comment_ref === undefined ? judged : { ...judged, comment_ref };
  }

  /**
   * The sentences the judge gave beside its facts, each behind its name: the narrow condition of an unusual trigger,
   * the question that would settle an unverified finding, and what shows that a defect was there before the change.
   */
  private factSentences(finding: PlannedFinding): string[] {
    if ("judge_error" in finding) return [];

    const { trigger_condition, open_question, origin_evidence } = finding;

    return [
      ...(trigger_condition === undefined ? [] : [`trigger_condition ${terminalLine(trigger_condition)}`]),
      ...(open_question === undefined ? [] : [`open_question ${terminalLine(open_question)}`]),
      ...(origin_evidence === undefined ? [] : [`origin_evidence ${terminalLine(origin_evidence)}`]),
    ];
  }

  private configFields(config: ConfigSource): ConfigJson {
    return {
      file: ConfigLoader.CONFIG_FILE,
      from: config.from,
      base_commit: config.targetSha,
      change_differs: config.changed,
      ...(config.reason === undefined ? {} : { reason: config.reason }),
    };
  }

  private partFields(part: ReviewPart): ReviewPartJson {
    const { number, kind, files, fit, status, reason, diffCutAt, findings } = part;

    return {
      part: number,
      kind,
      files,
      fit,
      status,
      ...(reason === undefined ? {} : { reason }),
      ...(diffCutAt === undefined ? {} : { diff_cut_at: diffCutAt }),
      findings: findings.length,
    };
  }

  private notReviewedFields(file: NotReviewedFile): NotReviewedFileJson {
    return { file: file.path, part: file.part, reason: file.reason };
  }

  /**
   * The line of part `part` of `count`: its number, its kind, its count of files, the limit its diff was cut at, and
   * how its session ended, with the reason when it is not `reviewed`.
   */
  private partLine(part: ReviewPart, count: number): string {
    const files = part.files.length === 1 ? "1 file" : `${part.files.length} files`;
    const cutAt = part.diffCutAt === undefined ? "" : `, diff cut at ${part.diffCutAt} characters`;
    const reason = part.reason === undefined ? "" : ` (${terminalLine(part.reason)})`;

    return `  part ${part.number}/${count} ${part.kind}, ${files}${cutAt}: ${part.status}${reason}`;
  }

  private notReviewedLine(file: NotReviewedFile): string {
    return `  ${terminalLine(file.path)} (part ${file.part}: ${file.reason})`;
  }

  private skippedFileFields(file: SkippedFile): SkippedFileJson {
    return { file: file.path, rule: file.rule, ...(file.pattern === undefined ? {} : { pattern: file.pattern }) };
  }

  /** The line of one skipped file: its path and its rule, and after the rule `ignore` the glob that matched. */
  private skippedFileLine(file: SkippedFile): string {
    const rule = file.pattern === undefined ? file.rule : `${file.rule}: ${terminalLine(file.pattern)}`;

    return `  ${terminalLine(file.path)} (${rule})`;
  }

  private skillFields(skills: SkillReport): Pick<ReviewJson, "skills" | "skipped_skills" | "unlisted_skill_sources"> {
    return {
      skills: skills.uses.map((use) => this.skillUseFields(use)),
      skipped_skills: skills.skipped.map(({ origin, path, reason }) => ({ origin, path, reason })),
      unlisted_skill_sources: skills.unlisted.map(({ origin, reason }) => ({ origin, reason })),
    };
  }

  private skillUseFields(use: SkillUse): SkillJson {
    const { id, origin, digest, read, closed } = use;

    return {
      id,
      origin,
      ...(digest === undefined ? {} : { digest }),
      read,
      ...(closed === undefined ? {} : { closed }),
    };
  }

  /**
   * The `skills:` line: each skill by its id, with whether a model read a file of it, or the reason it was closed;
   * `none` when every skill that was found was left out.
   */
  private skillSummary(uses: readonly SkillUse[]): string {
    if (uses.length === 0) return "skills: none";

    const skills = uses.map((use) => {
      const state = use.closed === undefined ? (use.read ? "read" : "not read") : `closed: ${terminalLine(use.closed)}`;

      return `${terminalLine(use.id)} (${state})`;
    });

    return `skills: ${skills.join(", ")}`;
  }

  /** The line of one skill that was left out: its origin and its path there, and the reason. */
  private skippedSkillLine(skill: SkippedSkill): string {
    return `  ${terminalLine(skill.origin)}:${terminalLine(skill.path)} (${terminalLine(skill.reason)})`;
  }

  private mergeRequestFields(mergeRequest: ReviewedMergeRequest): MergeRequestJson {
    const { tenant, kind, host, projectId, number, title, state, headSha, baseSha } = mergeRequest;

    return {
      tenant,
      platform: { kind, host },
      project: { id: projectId },
      mr: number,
      title,
      state,
      head_sha: headSha,
      base_sha: baseSha,
    };
  }

  private scopeFields(scope: ReviewScope): ReviewScopeJson {
    if (scope.kind === "incremental") return { review_scope: scope.kind, reviewed_from_sha: scope.fromSha };

    return {
      review_scope: scope.kind,
      ...(scope.fallback === undefined ? {} : { full_fallback_reason: scope.fallback }),
    };
  }

  private short(commit: string): string {
    return commit.slice(0, ReviewPrinter.SHORT_COMMIT);
  }

  /**
   * The `scope:` line of a review of `mergeRequest` at the commit `headSha`: the whole change, the whole change with
   * the reason why the review was not incremental, the commits after the last reviewed one, or nothing new.
   */
  private scopeSummary(scope: ReviewScope, mergeRequest: ReviewedMergeRequest, headSha: string): string {
    if (scope.kind === "incremental") {
      const last = `last reviewed commit ${this.short(scope.fromSha)}`;
      const { noun } = platformWords(mergeRequest.kind);

      return scope.fromSha === headSha
        ? `scope: nothing new since ${last}; --full reviews the whole ${noun} again`
        : `scope: incremental, since ${last}`;
    }

    if (scope.fallback === undefined) return "scope: full";

    const last =
      scope.lastReviewedSha === undefined ? "" : ` (last reviewed commit ${this.short(scope.lastReviewedSha)})`;

    return `scope: full, fallback: ${ReviewPrinter.FALLBACKS[scope.fallback]}${last}`;
  }

  private commentPlanFields(plan: CommentPlan): CommentPlanJson {
    return {
      line_comments: plan.lineComments.map(({ file, startLine, endLine, body, ref }) => ({
        file,
        start_line: startLine,
        end_line: endLine,
        body,
        ...(ref === undefined ? {} : { comment_ref: ref }),
      })),
      summary: {
        body: plan.summary.body,
        ...(plan.summary.ref === undefined ? {} : { comment_ref: plan.summary.ref }),
      },
    };
  }

  private commentPlanSummary(plan: CommentPlan): string {
    const { inline, summary, duplicate, stored } = plan.counts;

    return `comment plan: ${inline} line comments, ${summary} in the summary, ${duplicate} already written, ${stored} stored`;
  }

  /** The line of a review that wrote its comments: how many line comments are written, and the summary comment by its ref. */
  private writtenSummary(plan: CommentPlan): string {
    const summary = plan.summary.ref === undefined ? "not written" : terminalLine(plan.summary.ref);

    return `comments written: ${plan.lineComments.length} line comments, summary comment ${summary}`;
  }

  private mergeRequestSummary(
    mergeRequest: ReviewedMergeRequest,
    ciMergeRequest: CiMergeRequestNumber | undefined,
  ): string {
    const { tenant, kind, host, projectId, number, title, state } = mergeRequest;
    const source = ciMergeRequest === undefined ? "" : `, number from ${ciMergeRequest.variable}`;

    return `merge request: #${number} ${terminalLine(title)} (${state}), ${kind} ${terminalLine(host)}, project ${terminalLine(projectId)}, tenant ${terminalLine(tenant)}${source}`;
  }

  private judgeSummary(finding: PlannedFinding): string {
    if ("judge_error" in finding) return `judge_error ${terminalLine(finding.judge_error)}, action ${finding.action}`;

    const ref = finding.comment_ref === undefined ? "" : `, comment_ref ${terminalLine(finding.comment_ref)}`;

    const facts = `verdict ${this.verdict(finding)}, impact ${finding.impact}, trigger ${finding.trigger}, fix_effort ${finding.fix_effort}, origin ${finding.origin}`;

    return `${facts}, priority ${finding.priority}, score ${finding.score}, action ${finding.action}${ref}`;
  }

  /**
   * The verdict that counted for `finding`, and after it, when the judge said another, a note that names the judge's
   * verdict and, for the trigger `unknown`, why it did not count.
   */
  private verdict(finding: Pick<JudgeLabelFields, "verdict" | "judge_verdict" | "trigger">): string {
    if (finding.judge_verdict === undefined) return finding.verdict;

    const reason = finding.trigger === "unknown" ? ", but the trigger is unknown" : "";

    return `${finding.verdict} (the judge said ${finding.judge_verdict}${reason})`;
  }

  private usageSummary(entry: UsageEntry): string {
    const cache = [
      entry.cache_read_tokens === undefined ? undefined : `cache read ${entry.cache_read_tokens}`,
      entry.cache_write_tokens === undefined ? undefined : `cache write ${entry.cache_write_tokens}`,
    ].filter((part) => part !== undefined);

    return `usage: ${entry.role} ${entry.provider}/${entry.model}: ${entry.calls} calls, ${entry.input_tokens} input tokens, ${entry.output_tokens} output tokens${cache.length > 0 ? `, ${cache.join(", ")}` : ""}`;
  }

  private printText(result: ReviewResult, ciMergeRequest: CiMergeRequestNumber | undefined): void {
    const { io } = this;

    if (result.mergeRequest !== undefined) {
      io.out(this.mergeRequestSummary(result.mergeRequest, ciMergeRequest));
    }

    const from = result.scope.kind === "incremental" ? result.scope.fromSha : result.baseSha;

    io.out(
      `review: ${this.short(from)}..${this.short(result.headSha)}, ${result.changedFiles.length} changed files, prompt reviewer ${result.promptVersion}`,
    );

    if (result.mergeRequest !== undefined) {
      io.out(this.scopeSummary(result.scope, result.mergeRequest, result.headSha));
    }

    if (result.skippedFiles.length > 0) io.out(`skipped files: ${result.skippedFiles.length}`);

    for (const file of result.skippedFiles) io.out(this.skippedFileLine(file));

    if (result.skills !== undefined) {
      const { uses, skipped, unlisted } = result.skills;

      io.out(this.skillSummary(uses));

      if (skipped.length > 0) io.out(`skipped skills: ${skipped.length}`);

      for (const skill of skipped) io.out(this.skippedSkillLine(skill));

      if (unlisted.length > 0) io.out(`skill sources not listed: ${unlisted.length}`);

      for (const source of unlisted) io.out(`  ${terminalLine(source.origin)} (${terminalLine(source.reason)})`);
    }

    const { parts } = result;

    if (parts.length > 1 || parts.some((part) => part.diffCutAt !== undefined)) {
      io.out(`parts: ${parts.length}`);

      for (const part of parts) {
        io.out(this.partLine(part, parts.length));

        for (const file of part.files) io.out(`    ${terminalLine(file)}`);
      }
    }

    if (result.reviewerPartialReason !== undefined) io.out(`review: PARTIAL (${result.reviewerPartialReason})`);
    if (result.judgePartialReason !== undefined) io.out(`judge: PARTIAL (${result.judgePartialReason})`);

    if (result.notReviewed.length > 0) {
      io.out(`review: PARTIAL, not reviewed files: ${result.notReviewed.length}`);

      for (const file of result.notReviewed) io.out(this.notReviewedLine(file));
    }

    io.out(`findings: ${result.findings.length}`);

    if (result.commentPlan !== undefined) io.out(this.commentPlanSummary(result.commentPlan));

    if (result.commentPlan !== undefined && result.unwritten !== undefined) {
      io.out(this.writtenSummary(result.commentPlan));
    }

    for (const finding of result.findings) {
      io.out(
        `- ${terminalLine(finding.file)}:${finding.start_line}-${finding.end_line} [${finding.category}] ${terminalLine(finding.title)}`,
      );

      io.out(`  ${this.judgeSummary(finding)}`);

      io.out(`  ${terminalLine(finding.body)}`);

      io.out(`  fix ${terminalLine(finding.fix)}`);

      if (!("judge_error" in finding)) io.out(`  rationale ${terminalLine(finding.rationale)}`);

      for (const sentence of this.factSentences(finding)) io.out(`  ${sentence}`);

      for (const item of finding.evidence) {
        io.out(
          `  evidence ${terminalLine(item.location)}${item.note === undefined ? "" : `: ${terminalLine(item.note)}`}`,
        );
      }
    }

    const dropped = Object.entries(result.dropped);

    if (dropped.length > 0) io.out(`dropped: ${dropped.map(([reason, count]) => `${reason} ${count}`).join(", ")}`);
    if (result.clipped > 0) io.out(`clipped to ${CandidateFilter.MAX_FINDING_LINES} lines: ${result.clipped}`);
    for (const entry of result.usage) io.out(this.usageSummary(entry));

    io.out(`tool calls: ${result.toolCalls}`);

    io.out(`judge tool calls: ${result.judgeToolCalls}`);
  }
}
