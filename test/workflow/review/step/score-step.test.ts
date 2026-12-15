import { afterEach, describe, expect, test } from "bun:test";
import { ConfigLoader } from "../../../../src/capability/config/ConfigLoader.ts";
import { ScoreStep } from "../../../../src/workflow/review/step/ScoreStep.ts";
import { mockClient, promptText } from "../../../test-utils.ts";
import { candidates, cleanDirs, goodCandidate, labels, repoWithBranch, reviewComponent } from "../review-utils.ts";

afterEach(cleanDirs);

const USAGE = {
  role: "judge",
  provider: "anthropic",
  model: "m",
  input_tokens: 1,
  output_tokens: 1,
  calls: 2,
} as const;

describe("score flow step", () => {
  test("the ChatGPT example keeps the default thresholds and selects the two models independently", async () => {
    const example = new URL("../../../../examples/chatgpt.yml", import.meta.url);
    const parsed = new ConfigLoader().parse(await Bun.file(example).text());

    if (!parsed.ok) throw new Error(parsed.errors.join("\n"));

    expect(parsed.config.models.reviewer).toMatchObject({ provider: "chatgpt", model: "gpt-6.3-astra" });
    expect(parsed.config.models.judge).toMatchObject({ provider: "chatgpt", model: "gpt-6-luna", effort: "max" });
    expect(parsed.config.limits.max_judge_parallel).toBe(3);
    expect(parsed.config.thresholds).toEqual({ inline: 60, summary: 30 });
  });

  test("the optional summary threshold example sends verified 25-point findings to the audit and keeps lower scores stored", async () => {
    const example = new URL("../../../../examples/summary-25.yml", import.meta.url);
    const parsed = new ConfigLoader().parse(await Bun.file(example).text());

    if (!parsed.ok) throw new Error(parsed.errors.join("\n"));

    const { repo } = repoWithBranch();
    const other = { ...goodCandidate, title: "More expensive repair" };
    const state = await candidates(repo, [goodCandidate, other]);
    const unusual = { ...labels, trigger: "unusual", trigger_condition: "Only for empty input." } as const;

    const judged = {
      outcomes: [{ labels: unusual }, { labels: { ...unusual, fix_effort: "hard" as const } }],
      usage: USAGE,
      toolCalls: 0,
      unknownUsageCalls: 0,
      partialReason: undefined,
    };

    const step = await reviewComponent(ScoreStep);
    const reviewer = mockClient([{ text: JSON.stringify({ hold: [] }) }]);

    const input = {
      ...state,
      change: {
        ...state.change,
        title: "A local branch",
        description: "Preserve ordering",
        extraContext: "Also check retries",
      },
      judged,
      reviewerClient: reviewer.client,
    };

    expect((await step.execute(input)).findings.map((f) => f.action)).toEqual(["stored", "stored"]);
    expect(reviewer.calls).toHaveLength(0);

    const expired = await step.execute({ ...input, config: parsed.config, judgeDeadline: 0 });

    expect(expired.findings[0]?.action).toBe("summary");
    expect(reviewer.calls).toHaveLength(0);

    const result = await step.execute({ ...input, config: parsed.config, judgeDeadline: 60000 });

    expect(parsed.config.thresholds).toEqual({ inline: 60, summary: 25 });

    expect(result.findings).toMatchObject([
      { score: 25, action: "summary", verdict: "verified" },
      { score: 15, action: "stored", verdict: "verified" },
    ]);

    expect(reviewer.calls).toHaveLength(1);
    expect(promptText(reviewer.calls[0])).toContain(goodCandidate.title);

    for (const text of ["A local branch", "Preserve ordering", "Also check retries"])
      expect(promptText(reviewer.calls[0])).toContain(text);

    expect(promptText(reviewer.calls[0])).not.toContain(other.title);
  });

  test("the scorer gets the reviewer's category: a broken written rule the judge calls cosmetic goes to the summary", async () => {
    const { repo } = repoWithBranch();
    const rule = { ...goodCandidate, category: "convention" as const, title: "Not snake_case" };
    const style = { ...goodCandidate, title: "Style" };
    const cosmetic = { ...labels, impact: "cosmetic", trigger: "n/a", fix_effort: "n/a" } as const;
    const state = await candidates(repo, [rule, style]);

    const added = await (await reviewComponent(ScoreStep)).execute({
      ...state,
      judged: {
        outcomes: [{ labels: cosmetic }, { labels: cosmetic }],
        usage: USAGE,
        toolCalls: 0,
        unknownUsageCalls: 0,
        partialReason: undefined,
      },
    });

    expect(added.findings.map(({ title, ...finding }) => [title, "score" in finding ? finding : undefined])).toEqual([
      ["Not snake_case", expect.objectContaining({ impact: "cosmetic", priority: "P2", score: 45, action: "summary" })],
      ["Style", expect.objectContaining({ impact: "cosmetic", priority: "P3", score: 15, action: "stored" })],
    ]);
  });

  test("a verified finding whose trigger is unknown carries the verdict that counted, unverified, and the judge's own as judge_verdict; an ordinary one has no judge_verdict", async () => {
    const { repo } = repoWithBranch();
    const ordinary = { ...goodCandidate, title: "Ordinary" };
    const state = await candidates(repo, [goodCandidate, ordinary]);

    const unknown = {
      ...labels,
      impact: "broken",
      trigger: "unknown",
      open_question: "Who calls div?",
    } as const;

    const added = await (await reviewComponent(ScoreStep)).execute({
      ...state,
      judged: {
        outcomes: [{ labels: unknown }, { labels }],
        usage: USAGE,
        toolCalls: 0,
        unknownUsageCalls: 0,
        partialReason: undefined,
      },
    });

    expect(added.findings[0]).toEqual(
      expect.objectContaining({
        verdict: "unverified",
        judge_verdict: "verified",
        trigger: "unknown",
        priority: "P2",
        score: 35,
        action: "summary",
      }),
    );

    expect(added.findings[1]).toEqual(expect.objectContaining({ title: "Ordinary", verdict: "verified" }));
    expect(Object.keys(added.findings[1] ?? {})).not.toContain("judge_verdict");
  });

  test("a finding carries the sentences the judge gave, and none for a sentence that is left out or null", async () => {
    const { repo } = repoWithBranch();
    const second = { ...goodCandidate, title: "Second" };
    const third = { ...goodCandidate, title: "Third" };
    const state = await candidates(repo, [goodCandidate, second, third]);

    const asked = {
      ...labels,
      verdict: "unverified",
      impact: "broken",
      trigger: "unusual",
      origin: "pre_existing",
      trigger_condition: "Only when the cart is empty.",
      open_question: "Is the cart ever empty at checkout?",
      origin_evidence: "Line 1 divided by y before this change.",
    } as const;

    const empty = { ...labels, trigger_condition: null, open_question: null, origin_evidence: null };
    const unasked = { ...labels, verdict: "unverified", impact: "broken", open_question: null } as const;

    const added = await (await reviewComponent(ScoreStep)).execute({
      ...state,
      judged: {
        outcomes: [{ labels: asked }, { labels: empty }, { labels: unasked }],
        usage: USAGE,
        toolCalls: 0,
        unknownUsageCalls: 0,
        partialReason: undefined,
      },
    });

    expect(added.findings).toEqual([
      {
        ...goodCandidate,
        verdict: "unverified",
        impact: "broken",
        trigger: "unusual",
        fix_effort: "easy",
        origin: "pre_existing",
        open_question: "Is the cart ever empty at checkout?",
        trigger_condition: "Only when the cart is empty.",
        origin_evidence: "Line 1 divided by y before this change.",
        rationale: "y is never checked",
        priority: "P2",
        score: 18,
        action: "summary",
      },
      {
        ...second,
        verdict: "verified",
        impact: "degraded",
        trigger: "normal",
        fix_effort: "easy",
        origin: "introduced",
        rationale: "y is never checked",
        priority: "P2",
        score: 45,
        action: "summary",
      },
      {
        ...third,
        verdict: "unverified",
        impact: "broken",
        trigger: "normal",
        fix_effort: "easy",
        origin: "introduced",
        rationale: "y is never checked",
        priority: "P1",
        score: 38,
        action: "stored",
      },
    ]);

    for (const finding of added.findings.slice(1)) {
      expect(Object.keys(finding)).not.toContain("open_question");
      expect(Object.keys(finding)).not.toContain("trigger_condition");
      expect(Object.keys(finding)).not.toContain("origin_evidence");
    }
  });

  test("an incomplete review keeps scores and judge errors without starting the audit", async () => {
    const { repo } = repoWithBranch();
    const second = { ...goodCandidate, title: "Second" };
    const third = { ...goodCandidate, title: "Third" };
    const state = await candidates(repo, [goodCandidate, second, third]);

    const added = await (await reviewComponent(ScoreStep)).execute({
      ...state,
      judged: {
        outcomes: [{ labels }, { judgeError: { reason: "model_error", message: "overloaded" } }],
        usage: { role: "judge", provider: "anthropic", model: "m", input_tokens: 1, output_tokens: 1, calls: 2 },
        toolCalls: 0,
        unknownUsageCalls: 0,
        partialReason: undefined,
      },
    });

    expect(added).toEqual({
      findings: [
        {
          ...goodCandidate,
          verdict: "verified",
          impact: "degraded",
          trigger: "normal",
          fix_effort: "easy",
          origin: "introduced",
          rationale: "y is never checked",
          priority: "P2",
          score: 45,
          action: "summary",
        },
        { ...second, judge_error: "model_error: overloaded", action: "stored" },
        { ...third, judge_error: "harness_error: the finding was not judged", action: "stored" },
      ],
    });
  });
});
