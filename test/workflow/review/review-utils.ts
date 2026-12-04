import { rmSync } from "node:fs";
import type { Class } from "@asenajs/ioc";
import { type After, WorkflowEnd } from "@kerpetensh/harness-kit";
import { startKerpeten } from "../../../src/app/app-utils.ts";
import { KerpetenApp } from "../../../src/app/KerpetenApp.ts";
import { ConfigLoader } from "../../../src/capability/config/ConfigLoader.ts";
import type { KerpetenConfig } from "../../../src/capability/config/types/config.ts";
import type { JudgeOutput } from "../../../src/harnesses/judge/types/judge.ts";
import type { ReviewerFinding, ReviewerStage } from "../../../src/harnesses/review/types/review.ts";
import type { CandidateStep } from "../../../src/workflow/review/step/CandidateStep.ts";
import { ChangeStep } from "../../../src/workflow/review/step/ChangeStep.ts";
import type { ReviewScopeStep } from "../../../src/workflow/review/step/ReviewScopeStep.ts";
import type { SkillStep } from "../../../src/workflow/review/step/SkillStep.ts";
import type { WrittenCommentStep } from "../../../src/workflow/review/step/WrittenCommentStep.ts";
import type { ReviewChange, ReviewedChange, ReviewInput } from "../../../src/workflow/review/types/review-workflow.ts";
import { runStep } from "../../app/app-utils.ts";
import { commit, sh, tempRepo, write } from "../../capability/git/git-utils.ts";
import { log } from "../../harnesses/harnesses-utils.ts";
import { mockClient } from "../../test-utils.ts";

export const dirs: string[] = [];

/** A component of a started container of the components the CLI runs with, whose clock is `now`. */
export async function reviewComponent<T>(target: Class<T>, now: () => number = () => 0): Promise<T> {
  const { app } = await startKerpeten({ io: { out: () => {}, err: () => {} }, env: {}, now }, KerpetenApp.COMPONENTS);

  return app.resolve(target);
}

export const good: ReviewerFinding = {
  file: "./src/a.ts",
  start_line: 2,
  end_line: 2,
  category: "bug",
  title: "Division by zero",
  body: "y can be 0",
  fix: "Throw when y is 0.",
  evidence: [{ location: "src/a.ts:2" }],
};

export function config(extra = ""): KerpetenConfig {
  const parsed = new ConfigLoader().parse(
    `models:\n  reviewer: { provider: anthropic, model: m }\n  judge: { provider: anthropic, model: m }\n${extra}`,
  );

  if (!parsed.ok) throw new Error(parsed.errors.join("\n"));

  return parsed.config;
}

/**
 * What belongs to a run besides its change: a dry run, the default configuration, two model clients never called and
 * a silent log.
 */
export function runValues(): Pick<ReviewInput, "dryRun" | "config" | "reviewerClient" | "judgeClient" | "log"> {
  return {
    dryRun: true,
    config: config(),
    reviewerClient: mockClient([]).client,
    judgeClient: mockClient([]).client,
    log,
  };
}

/**
 * The target of a review of the branch checked out in `repo` against `rev`, as the target workflow finds it: no merge
 * request, the commit of `rev` and the merge base of that commit and HEAD. Its configuration is the one of that commit,
 * and the change holds the same.
 */
export function branchReview(repo: string, rev = "main"): Pick<ReviewInput, "target" | "configSource"> {
  const targetSha = sh(repo, ["rev-parse", "--verify", `${rev}^{commit}`]);

  return {
    target: { mergeRequest: undefined, targetSha, baseSha: sh(repo, ["merge-base", targetSha, "HEAD"]) },
    configSource: { from: "base", targetSha, changed: false },
  };
}

export function cleanDirs(): void {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export function repoWithBranch(): { repo: string; base: string; head: string } {
  const repo = tempRepo("kerpeten-flow step-");

  dirs.push(repo);
  write(repo, { "src/a.ts": "export const a = 1;\n", "README.md": "x\n" });

  const base = commit(repo, "base");

  sh(repo, ["checkout", "-q", "-b", "feature"]);

  write(repo, { "src/a.ts": "export const a = 1;\nexport const div = (x: number, y: number) => x / y;\n" });

  const head = commit(repo, "add div\n\nIt divides.");

  return { repo, base, head };
}

/** The state of a review of no merge request after its change was read: no comment of a merge request was looked for. */
export async function changed(repo: string): Promise<After<typeof WrittenCommentStep>> {
  const state: ReviewInput = { repo, ...branchReview(repo), pathEnv: process.env.PATH ?? "", ...runValues() };
  const added = await runStep(await reviewComponent(ChangeStep), state);

  if (added instanceof WorkflowEnd) throw new Error("the change is empty");

  return { ...state, ...added, written: undefined };
}

/** The whole of `change` as the part a run reviews: what the scope flow step adds for a full review. */
export function wholeChange(change: ReviewChange): ReviewedChange {
  return {
    scope: { kind: "full" },
    fromSha: change.baseSha,
    patch: change.patch,
    files: change.files,
    changedFiles: change.changedFiles,
    skippedFiles: change.skippedFiles,
    commitMessages: "",
  };
}

/** The state of a review of no merge request after its scope was chosen: the whole change. */
export async function scoped(repo: string): Promise<After<typeof ReviewScopeStep>> {
  const state = await changed(repo);

  return { ...state, reviewed: wholeChange(state.change) };
}

/** The reviewer flow step of one part, reviewed whole, that gave `findings`. */
export function reviewerRun(findings: readonly ReviewerFinding[]): ReviewerStage {
  return {
    completed: true,
    findings,
    partialReason: undefined,
    error: undefined,
    usage: { role: "reviewer", provider: "anthropic", model: "m", input_tokens: 1, output_tokens: 1, calls: 1 },
    unknownUsageCalls: 0,
    toolCalls: 0,
    steps: 1,
    promptVersion: "v1",
    parts: [
      {
        number: 1,
        kind: "code",
        files: ["src/a.ts"],
        fit: "within_budget",
        status: "reviewed",
        findings,
        toolCalls: 0,
        steps: 1,
      },
    ],
    notReviewed: [],
  };
}

export const labels: JudgeOutput = {
  impact: "degraded",
  trigger: "normal",
  fix_effort: "easy",
  verdict: "verified",
  origin: "introduced",
  rationale: "y is never checked",
  evidence: [{ location: "src/a.ts:2" }],
};

/** The state of a review after its skills were listed: a repository without a skill. */
export async function skilled(repo: string): Promise<After<typeof SkillStep>> {
  return { ...(await scoped(repo)), skillList: { text: "", listed: [], leftOut: 0 } };
}

export async function candidates(repo: string, kept: readonly ReviewerFinding[]): Promise<After<typeof CandidateStep>> {
  return {
    ...(await skilled(repo)),
    review: reviewerRun(kept),
    candidates: { kept, dropped: {}, clipped: 0 },
  };
}
