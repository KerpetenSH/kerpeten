import { rmSync } from "node:fs";
import type { Class } from "@asenajs/ioc";
import { type After, WorkflowEnd } from "@kerpetensh/harness-kit";
import { startKerpeten } from "../../../src/app/app-utils.ts";
import { KerpetenApp } from "../../../src/app/KerpetenApp.ts";
import { ConfigLoader } from "../../../src/capability/config/ConfigLoader.ts";
import type { KerpetenConfig } from "../../../src/capability/config/types/config.ts";
import type { JudgeOutput } from "../../../src/harnesses/judge/types/judge.ts";
import type { ReviewerFinding, ReviewerRequest, ReviewerStage } from "../../../src/harnesses/review/types/review.ts";
import { ChangeStep } from "../../../src/workflow/review/step/ChangeStep.ts";
import type { ConsolidateStep } from "../../../src/workflow/review/step/ConsolidateStep.ts";
import type { ReviewScopeStep } from "../../../src/workflow/review/step/ReviewScopeStep.ts";
import type { SkillStep } from "../../../src/workflow/review/step/SkillStep.ts";
import type { WrittenCommentStep } from "../../../src/workflow/review/step/WrittenCommentStep.ts";
import type { ReviewChange, ReviewedChange, ReviewInput } from "../../../src/workflow/review/types/review-workflow.ts";
import { runStep } from "../../app/app-utils.ts";
import { commit, sh, tempRepo, write } from "../../capability/git/git-utils.ts";
import { log } from "../../harnesses/harnesses-utils.ts";
import { mockClient } from "../../test-utils.ts";

export const dirs: string[] = [];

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

export function runValues(): Pick<ReviewInput, "dryRun" | "config" | "reviewerClient" | "judgeClient" | "log"> {
  return {
    dryRun: true,
    config: config(),
    reviewerClient: mockClient([]).client,
    judgeClient: mockClient([]).client,
    log,
  };
}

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

export async function changed(repo: string): Promise<After<typeof WrittenCommentStep>> {
  const state: ReviewInput = { repo, ...branchReview(repo), pathEnv: process.env.PATH ?? "", ...runValues() };
  const added = await runStep(await reviewComponent(ChangeStep), state);

  if (added instanceof WorkflowEnd) throw new Error("the change is empty");

  return { ...state, ...added, written: undefined };
}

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

export async function scoped(repo: string): Promise<After<typeof ReviewScopeStep>> {
  const state = await changed(repo);

  return { ...state, reviewed: wholeChange(state.change) };
}

export const reviewerInput: ReviewerRequest = {
  title: "Add div",
  description: "Adds a helper that divides.",
  patch: "",
  changedFiles: ["src/a.ts"],
  skippedFiles: [],
  known: [],
  rules: [],
  commentLanguage: "en",
  promptVersion: "v1",
};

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
        files: ["src/a.ts"],
        fit: "within_budget",
        status: "reviewed",
        findings,
        toolCalls: 0,
        steps: 1,
      },
    ],
    inputs: [reviewerInput],
    notReviewed: [],
    compactions: 0,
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

export async function skilled(repo: string): Promise<After<typeof SkillStep>> {
  return { ...(await scoped(repo)), skillList: { text: "", listed: [], leftOut: 0 } };
}

export async function candidates(
  repo: string,
  kept: readonly ReviewerFinding[],
): Promise<After<typeof ConsolidateStep>> {
  const listed = { kept, parts: kept.map(() => 1), dropped: {}, clipped: 0 };

  return {
    ...(await skilled(repo)),
    review: reviewerRun(kept),
    judgeWindow: 200_000,
    candidates: listed,
    consolidated: { candidates: listed, usage: [], merged: 0 },
  };
}
