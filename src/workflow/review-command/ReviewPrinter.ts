import { Inject, Service } from "@asenajs/ioc";
import { type KitInstances, KitNames, type SkillUse, type SkippedSkill } from "@kerpetensh/harness-kit";
import type { CiMergeRequestNumber } from "../../capability/ci/types/ci.ts";
import { ConfigLoader } from "../../capability/config/ConfigLoader.ts";
import { platformWords } from "../../capability/platform/platform-utils.ts";
import type { GuideFinding } from "../../harnesses/guide/types/guide.ts";
import { CandidateFilter } from "../../harnesses/review/CandidateFilter.ts";
import type { JudgeLabelFields, NotReviewedFile, ReviewPart } from "../../harnesses/review/types/review.ts";
import type { UsageEntry } from "../../harnesses/types/harnesses.ts";
import type { SkippedFile } from "../../layer/change/types/change.ts";
import { extraReviewCounts } from "../../layer/comment/comment-utils.ts";
import type {
  CommentPlan,
  ExtraReviewReport,
  KnownFinding,
  NotValidExtraFinding,
  PlaceableExtraFinding,
  PlannedExtraFinding,
  PlannedFinding,
} from "../../layer/comment/types/comment.ts";
import { safeJson, terminalLine, wholePath } from "../../text/text-utils.ts";
import type {
  ConfigSource,
  FullFallbackReason,
  McpServerReport,
  ReportedGuide,
  ReviewedMergeRequest,
  ReviewResult,
  ReviewScope,
  SkillReport,
} from "../review/types/review-workflow.ts";
import type {
  CommentPlanJson,
  ConfigJson,
  ExtraReviewJson,
  GuideJson,
  McpServerJson,
  MergeRequestJson,
  NotReviewedFileJson,
  ReviewJson,
  ReviewPartJson,
  ReviewScopeJson,
  SkillJson,
  SkippedFileJson,
} from "./types/review-command.ts";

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
      ...(result.extraReviews === undefined
        ? {}
        : { extra_reviews: result.extraReviews.map((report) => this.extraReviewFields(report, result.findings)) }),
      findings: result.findings.map((finding) => this.outputFields(finding)),
      ...(result.commentPlan === undefined ? {} : { comment_plan: this.commentPlanFields(result.commentPlan) }),
      ...(result.thumbsDownsUnread === undefined ? {} : { thumbs_downs_unread: result.thumbsDownsUnread }),
      ...(result.memoryProblem === undefined ? {} : { known_findings_problem: result.memoryProblem }),
      ...(result.guide === undefined ? {} : { guide: this.guideFields(result.guide) }),
      usage: result.usage,
    };

    this.io.out(safeJson(output));
  }

  private outputFields(finding: PlannedFinding): PlannedFinding {
    const { file, start_line, end_line, category, fingerprint, title, body, fix, evidence } = finding;
    const reviewer = { file, start_line, end_line, category, fingerprint, title, body, fix, evidence };

    if ("extra_review" in finding) return { ...reviewer, ...this.extraFindingFields(finding) };

    if ("judge_error" in finding) return { ...reviewer, judge_error: finding.judge_error, action: finding.action };

    if (finding.action === "suppressed_known") return { ...reviewer, ...this.knownFields(finding) };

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
      ...(finding.audit_reason === undefined ? {} : { audit_reason: finding.audit_reason }),
      rationale,
      priority,
      score,
      action,
    };

    return comment_ref === undefined ? judged : { ...judged, comment_ref };
  }

  private knownFields({ action, comment_ref }: KnownFinding): Pick<KnownFinding, "action" | "comment_ref"> {
    return { action, ...(comment_ref === undefined ? {} : { comment_ref }) };
  }

  private extraFindingFields(finding: PlannedExtraFinding) {
    const { extra_review } = finding;

    if ("judge_error" in finding) return { extra_review, judge_error: finding.judge_error, action: finding.action };

    if (finding.action === "suppressed_known") return { extra_review, ...this.knownFields(finding) };

    const { verdict, rationale } = finding;

    if (verdict === "not_valid") return { extra_review, verdict, rationale, action: finding.action };

    const { action, duplicate_of, comment_ref } = finding;

    return {
      extra_review,
      verdict,
      rationale,
      action,
      ...(duplicate_of === undefined ? {} : { duplicate_of }),
      ...(comment_ref === undefined ? {} : { comment_ref }),
    };
  }

  private extraReviewFields(report: ExtraReviewReport, findings: readonly PlannedFinding[]): ExtraReviewJson {
    const { name, status, reviewerReason, judgeReason, error } = report;
    const counts = extraReviewCounts(findings, name);

    return {
      name,
      status,
      ...(reviewerReason === undefined ? {} : { reviewer_reason: reviewerReason }),
      ...(judgeReason === undefined ? {} : { judge_reason: judgeReason }),
      ...(error === undefined ? {} : { error }),
      findings: Object.values(counts).reduce((total, count) => total + count, 0),
      counts,
    };
  }

  private extraReviewLine(report: ExtraReviewReport, findings: readonly PlannedFinding[]): string {
    const shown = this.extraReviewFields(report, findings);

    const reasons = [
      shown.reviewer_reason === undefined ? undefined : `reviewer ${shown.reviewer_reason}`,
      shown.judge_reason === undefined ? undefined : `judge ${shown.judge_reason}`,
      shown.error === undefined ? undefined : terminalLine(shown.error),
    ].filter((reason) => reason !== undefined);

    const status = `${shown.status}${reasons.length === 0 ? "" : ` (${reasons.join("; ")})`}`;

    const counts = Object.entries(shown.counts)
      .filter(([, count]) => count > 0)
      .map(([outcome, count]) => `${outcome} ${count}`);

    return `extra review ${shown.name}: ${status}, findings: ${shown.findings}${counts.length === 0 ? "" : ` (${counts.join(", ")})`}`;
  }

  private factSentences(finding: PlannedFinding): string[] {
    if ("judge_error" in finding || "extra_review" in finding || finding.action === "suppressed_known") return [];

    const { trigger_condition, open_question, origin_evidence } = finding;

    return [
      ...(finding.audit_reason === undefined ? [] : [`audit_reason ${finding.audit_reason}`]),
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
      ...(config.organization === undefined ? {} : { organization: config.organization }),
    };
  }

  private partFields(part: ReviewPart): ReviewPartJson {
    const { number, files, fit, status, reason, diffCutAt, findings } = part;

    return {
      part: number,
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

  private partLine(part: ReviewPart, count: number): string {
    const files = part.files.length === 1 ? "1 file" : `${part.files.length} files`;
    const cutAt = part.diffCutAt === undefined ? "" : `, diff cut at ${part.diffCutAt} characters`;
    const reason = part.reason === undefined ? "" : ` (${terminalLine(part.reason)})`;

    return `  part ${part.number}/${count}, ${files}${cutAt}: ${part.status}${reason}`;
  }

  private notReviewedLine(file: NotReviewedFile): string {
    return `  ${terminalLine(file.path)} (part ${file.part}: ${file.reason})`;
  }

  private skippedFileFields(file: SkippedFile): SkippedFileJson {
    return { file: file.path, rule: file.rule, ...(file.pattern === undefined ? {} : { pattern: file.pattern }) };
  }

  private guideFields(reported: ReportedGuide): GuideJson {
    if (reported.kind === "skipped") return { skipped: reported.reason };

    const { guide, commentRef } = reported;

    return {
      head: guide.headSha,
      summary: guide.summary,
      stages: guide.stages,
      stops: guide.stops,
      mechanical: guide.mechanical.map((file) => this.skippedFileFields(file)),
      not_reviewed: guide.notReviewed,
      other_findings: guide.otherFindings,
      ...(commentRef === undefined ? {} : { comment_ref: commentRef }),
    };
  }

  private printGuide(reported: ReportedGuide): void {
    const { io } = this;

    if (reported.kind === "skipped") {
      io.out(`guide: not written (${terminalLine(reported.reason)})`);

      return;
    }

    const { guide, commentRef } = reported;

    io.out(`guide: of commit ${this.short(guide.headSha)}; later commits are not in it`);
    io.out(`  summary ${terminalLine(guide.summary)}`);
    io.out(`  flow ${guide.stages.map((stage) => `${terminalLine(stage.name)} (${stage.status})`).join(" > ")}`);

    for (const [index, stop] of guide.stops.entries()) {
      io.out(`  stop ${index + 1}: ${terminalLine(stop.title)} [${stop.depth}]`);
      io.out(`    files ${stop.files.map((file) => wholePath(file)).join(", ")}`);
      io.out(`    check ${terminalLine(stop.check)}`);

      for (const finding of stop.findings) io.out(`    ${this.guideFindingLine(finding)}`);
    }

    if (guide.mechanical.length > 0) io.out(`  not needing a read: ${guide.mechanical.length}`);

    for (const file of guide.mechanical) io.out(`    ${wholePath(file.path)} (${this.skippedRule(file)})`);

    if (guide.notReviewed.length > 0) io.out(`  not reviewed whole: ${guide.notReviewed.length}`);

    for (const path of guide.notReviewed) io.out(`    ${wholePath(path)}`);

    if (guide.otherFindings.length > 0) io.out(`  findings outside the stops: ${guide.otherFindings.length}`);

    for (const finding of guide.otherFindings) io.out(`    ${this.guideFindingLine(finding)}`);

    if (commentRef !== undefined) io.out(`  guide comment ${terminalLine(commentRef)}`);
  }

  private guideFindingLine(finding: GuideFinding): string {
    const { file, start_line, end_line, priority, score, title } = finding;

    return `finding ${wholePath(file)}:${start_line}-${end_line} ${priority} score ${score}: ${terminalLine(title)}`;
  }

  private skippedFileLine(file: SkippedFile): string {
    return `  ${terminalLine(file.path)} (${this.skippedRule(file)})`;
  }

  private skippedRule(file: SkippedFile): string {
    return file.pattern === undefined ? file.rule : `${file.rule}: ${terminalLine(file.pattern)}`;
  }

  private skillFields(
    skills: SkillReport,
  ): Pick<ReviewJson, "skills" | "skipped_skills" | "unlisted_skill_sources" | "mcp_servers"> {
    return {
      skills: skills.uses.map((use) => this.skillUseFields(use)),
      skipped_skills: skills.skipped.map(({ origin, path, reason }) => ({ origin, path, reason })),
      unlisted_skill_sources: skills.unlisted.map(({ origin, reason }) => ({ origin, reason })),
      ...(skills.servers.length === 0
        ? {}
        : { mcp_servers: skills.servers.map((server) => this.serverFields(server)) }),
    };
  }

  private serverFields(server: McpServerReport): McpServerJson {
    const { name, connected, skills, reason, tools, toolsLeftOut } = server;

    return {
      name,
      connected,
      skills,
      ...(reason === undefined ? {} : { reason }),
      ...(tools === undefined ? {} : { tools: tools.map((tool) => ({ name: tool.name, calls: tool.calls })) }),
      ...(toolsLeftOut === undefined
        ? {}
        : { tools_left_out: toolsLeftOut.map((tool) => ({ name: tool.name, reason: tool.reason })) }),
    };
  }

  /** One line for the tools of the servers whose configuration names `tools`; `undefined` when none does. */
  private toolSummary(servers: readonly McpServerReport[], off: string | undefined): string | undefined {
    const named = servers.filter((server) => server.tools !== undefined || server.toolsLeftOut !== undefined);

    if (named.length === 0) return undefined;

    if (off !== undefined) return `mcp tools: off (${terminalLine(off)})`;

    const offered = named.flatMap((server) =>
      (server.tools ?? []).map(
        (tool) =>
          `${terminalLine(server.name)}/${terminalLine(tool.name)} (${tool.calls} ${tool.calls === 1 ? "call" : "calls"})`,
      ),
    );

    const left = named.flatMap((server) =>
      (server.toolsLeftOut ?? []).map(
        (tool) => `${terminalLine(server.name)}/${terminalLine(tool.name)} (${terminalLine(tool.reason)})`,
      ),
    );

    return `mcp tools: ${offered.length === 0 ? "none" : offered.join(", ")}${left.length === 0 ? "" : `; left out: ${left.join(", ")}`}`;
  }

  private serverSummary(servers: readonly McpServerReport[]): string {
    const shown = servers.map((server) => {
      const state = !server.connected
        ? "left out"
        : server.reason === undefined
          ? `${server.skills} ${server.skills === 1 ? "skill" : "skills"}`
          : `skills not listed: ${terminalLine(server.reason)}`;

      return `${terminalLine(server.name)} (${state})`;
    });

    return `mcp servers: ${shown.join(", ")}`;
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

  private skillSummary(uses: readonly SkillUse[]): string {
    if (uses.length === 0) return "skills: none";

    const skills = uses.map((use) => {
      const state = use.closed === undefined ? (use.read ? "read" : "not read") : `closed: ${terminalLine(use.closed)}`;

      return `${terminalLine(use.id)} (${state})`;
    });

    return `skills: ${skills.join(", ")}`;
  }

  private printServers(servers: readonly McpServerReport[], toolsOff: string | undefined): void {
    if (servers.length === 0) return;

    const left = servers.filter((server) => !server.connected);

    this.io.out(this.serverSummary(servers));

    if (left.length > 0) this.io.out(`mcp servers left out: ${left.length}`);

    for (const server of left) this.io.out(`  ${terminalLine(server.name)} (${terminalLine(server.reason ?? "")})`);

    const tools = this.toolSummary(servers, toolsOff);

    if (tools !== undefined) this.io.out(tools);
  }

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
    const { inline, summary, duplicate, known, stored } = plan.counts;

    return `comment plan: ${inline} line comments, ${summary} in the summary, ${duplicate} already written, ${known} known from a thumbs-down, ${stored} stored`;
  }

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

    if (finding.action === "suppressed_known") {
      const from =
        finding.comment_ref === undefined
          ? "known from an earlier merge request"
          : `comment_ref ${terminalLine(finding.comment_ref)}`;

      return `not judged, action ${finding.action}, ${from}`;
    }

    if ("extra_review" in finding) return this.extraJudgeSummary(finding);

    const ref = finding.comment_ref === undefined ? "" : `, comment_ref ${terminalLine(finding.comment_ref)}`;

    const facts = `verdict ${this.verdict(finding)}, impact ${finding.impact}, trigger ${finding.trigger}, fix_effort ${finding.fix_effort}, origin ${finding.origin}`;

    return `${facts}, priority ${finding.priority}, score ${finding.score}, action ${finding.action}${ref}`;
  }

  private extraJudgeSummary(finding: PlaceableExtraFinding | NotValidExtraFinding): string {
    const verdict = `verdict ${finding.verdict}, action ${finding.action}`;

    if (finding.verdict === "not_valid") return verdict;

    const { comment_ref, duplicate_of } = finding;
    const ref = comment_ref === undefined ? "" : `, comment_ref ${terminalLine(comment_ref)}`;

    const same =
      duplicate_of === undefined
        ? ""
        : `, same defect as ${terminalLine(duplicate_of.file)}:${duplicate_of.start_line}-${duplicate_of.end_line} ${terminalLine(duplicate_of.title)}`;

    return `${verdict}${ref}${same}`;
  }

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

      this.printServers(result.skills.servers, result.skills.toolsOff);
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

    for (const report of result.extraReviews ?? []) io.out(this.extraReviewLine(report, result.findings));

    io.out(`findings: ${result.findings.length}`);

    if (result.commentPlan !== undefined) io.out(this.commentPlanSummary(result.commentPlan));

    if (result.thumbsDownsUnread !== undefined) io.out(`thumbs-downs: ${terminalLine(result.thumbsDownsUnread)}`);

    if (result.memoryProblem !== undefined) io.out(`known findings: ${terminalLine(result.memoryProblem)}`);

    if (result.commentPlan !== undefined && result.unwritten !== undefined) {
      io.out(this.writtenSummary(result.commentPlan));
    }

    for (const finding of result.findings) {
      const review = "extra_review" in finding ? `[${finding.extra_review}] ` : "";

      io.out(
        `- ${terminalLine(finding.file)}:${finding.start_line}-${finding.end_line} ${review}[${finding.category}] ${terminalLine(finding.title)}`,
      );

      io.out(`  ${this.judgeSummary(finding)}`);

      io.out(`  ${terminalLine(finding.body)}`);

      io.out(`  fix ${terminalLine(finding.fix)}`);

      if (!("judge_error" in finding) && finding.action !== "suppressed_known") {
        io.out(`  rationale ${terminalLine(finding.rationale)}`);
      }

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

    if (result.guide !== undefined) this.printGuide(result.guide);

    for (const entry of result.usage) io.out(this.usageSummary(entry));

    io.out(`tool calls: ${result.toolCalls}`);

    io.out(`judge tool calls: ${result.judgeToolCalls}`);
  }
}
