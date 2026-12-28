import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "@kerpetensh/harness-kit";
import { runKerpeten } from "../../src/app/app-utils.ts";
import { Prompts } from "../../src/harnesses/Prompts.ts";
import { commit, sh, tempRepo, write } from "../capability/git/git-utils.ts";
import {
  fakeCli,
  fakeGitHub,
  GITHUB_ORIGIN,
  gitHub,
  pullJson,
  pushToGitHub,
  thumbsDownOnGitHub,
} from "../capability/platform/platform-utils.ts";
import type { FakeGitHubRules } from "../capability/platform/types/fake-github.ts";
import { mockClient, promptText, savedFindings, saveFinding, submitVerdict } from "../test-utils.ts";
import type { LanguageModelV4CallOptions, Scripted } from "../types/mock.ts";
import type { ExtraRunOptions } from "./types/extra.ts";

const KEY = "sk-test-secret-value-123";

const MODELS = `models:
  reviewer: { provider: anthropic, model: m-reviewer }
  judge: { provider: anthropic, model: m-judge }
`;

const PROMPT = "You review only performance. Leave {{x}} and {{comment_language}} and $& as they are.";

const PERFORMANCE = `extra_reviews:
  performance:
    prompt: "${PROMPT}"
`;

const BOTH = `${PERFORMANCE}  tenant-isolation:
    prompt: You review only tenant isolation.
`;

const NOTHING_HELD: Scripted = { text: JSON.stringify({ hold: [] }) };

const NOTHING_MERGED: Scripted = { text: JSON.stringify({ groups: [] }) };

const prompts = new Prompts();

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function finding(line: number, title: string, category = "bug") {
  return {
    file: "src/a.ts",
    start_line: line,
    end_line: line,
    category,
    title,
    body: `Body of ${title}`,
    fix: `Fix of ${title}`,
    evidence: [{ location: `src/a.ts:${line}` }],
  };
}

const labels = {
  impact: "broken_core",
  trigger: "normal",
  fix_effort: "easy",
  verdict: "verified",
  origin: "introduced",
  rationale: "nothing checks it",
  evidence: [{ location: "src/a.ts:2" }],
};

const hidden = { ...labels, impact: "cosmetic", trigger: "n/a", fix_effort: "n/a" };

function verdict(value: string, rationale = `it is ${value}`) {
  return { verdict: value, rationale, evidence: [{ location: "src/a.ts:3" }] };
}

function verdicts(...values: readonly unknown[]): Scripted[] {
  return values.map((value, index) => ({ toolCalls: [submitVerdict(value, index + 1)] }));
}

function merged(keep: number, merge: readonly number[]): Scripted {
  return { text: JSON.stringify({ groups: [{ keep, merge, title: "MERGED", body: "MERGED", fix: "MERGED" }] }) };
}

const LINES = Array.from({ length: 40 }, (_, index) => `export const v${index + 1} = ${index + 1};`);

function repo(extra = PERFORMANCE, files?: Readonly<Record<string, string>>) {
  const dir = tempRepo("kerpeten-cli-extra-repo-");

  dirs.push(dir);
  sh(dir, ["remote", "add", "origin", GITHUB_ORIGIN]);
  write(dir, { "src/a.ts": `${LINES.join("\n")}\n`, ".kerpeten.yml": `${MODELS}${extra}` });

  const base = commit(dir, "base");

  sh(dir, ["checkout", "-q", "-b", "feature"]);

  write(
    dir,
    files ?? {
      "src/a.ts": `${LINES.map((line, index) => (index >= 1 && index <= 8 ? `${line} // new` : line)).join("\n")}\n`,
    },
  );

  return { dir, base, head: commit(dir, "change eight lines") };
}

function bin(head: string, base: string, rules?: FakeGitHubRules): string {
  const dir = mkdtempSync(join(tmpdir(), "kerpeten-cli-extra-"));

  dirs.push(dir);
  fakeGitHub(dir, { pull: pullJson({ headSha: head, baseSha: base }), ...(rules === undefined ? {} : { rules }) });
  fakeCli(dir, "glab", {});

  return dir;
}

async function run(dir: string, options: ExtraRunOptions = {}) {
  const out: string[] = [];
  const err: string[] = [];

  const clients = [
    mockClient(options.reviewer ?? [...savedFindings([]), NOTHING_HELD]),
    mockClient(options.judge ?? []),
    mockClient(options.extraReviewer ?? []),
    mockClient(options.extraJudge ?? []),
  ] as const;

  let created = 0;

  const code = await runKerpeten(
    {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: { ANTHROPIC_API_KEY: KEY, PATH: `${options.bin ?? ""}:${process.env.PATH ?? ""}` },
      cwd: dir,
      now: options.now ?? (() => 0),
      createClient: () => {
        const next = clients[created++];

        if (next === undefined) throw new Error("no more clients are expected");

        return next.client;
      },
    },
    options.argv ?? ["review", "--mr", "12"],
  );

  return {
    code,
    created,
    out: out.join("\n"),
    err: err.join("\n"),
    json: () => JSON.parse(out.join("\n")),
    calls: clients.map((client) => client.calls),
  };
}

function system(call: LanguageModelV4CallOptions | undefined): unknown {
  return call?.prompt.find((message) => message.role === "system")?.content;
}

function requests(calls: readonly LanguageModelV4CallOptions[] = []): string {
  return JSON.stringify(calls.map(({ prompt, tools }) => ({ prompt, tools })))
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "NONCE")
    .replace(/call-\d+/g, "CALL")
    .replace(/finding-\d+/g, "KEY");
}

function summaryOf(place: string): string {
  return gitHub(place).conversation[0]?.body ?? "";
}

function lineComments(place: string): string[] {
  return gitHub(place).lineComments.map((comment) => `${comment.line}: ${comment.body}`);
}

describe("kerpeten review with extra_reviews", () => {
  test("a valid finding is a comment with the name of its review, one that is not valid is only counted", async () => {
    const { dir, base, head } = repo(BOTH);
    const github = bin(head, base);

    const result = await run(dir, {
      bin: github,
      reviewer: [...savedFindings([finding(2, "Normal defect")]), NOTHING_HELD],
      judge: verdicts(labels),
      extraReviewer: [
        ...savedFindings([
          finding(3, "Query in a loop", "performance"),
          finding(30, "List without a limit", "performance"),
          finding(4, "Not true", "performance"),
        ]),
        { text: "Done" },
      ],
      extraJudge: [...verdicts(verdict("valid"), verdict("valid"), verdict("not_valid")), NOTHING_MERGED],
    });

    expect(result.err).not.toContain(" ERROR ");
    expect(result.code).toBe(ExitCode.OK);
    expect(result.created).toBe(4);

    const [normal, extra, ...others] = lineComments(github);

    expect(others).toEqual([]);
    expect(normal).toStartWith("2: 🔴 **P0** · 🐛 Bug\n\n**Normal defect**");

    expect(extra).toStartWith(
      "3: **performance** · ⚡ Performance\n\n**Query in a loop**\n\nBody of Query in a loop\n\n---\n\n**🔧 Fix**\n\nFix of Query in a loop\n\n---\n\n<sub>👎 If you do not want",
    );

    expect(extra).toContain("<!-- kerpeten:finding v2 ");

    expect(summaryOf(github)).toBe(
      [
        "## Kerpeten review",
        `Reviewed commit ${head}. Line comments in this run: 2.`,
        "Extra review `performance`: 1 line comment, 1 in this summary, 1 checked and left out as not valid.",
        "Extra review `tenant-isolation`: found nothing to report.",
        "---",
        "### performance · List without a limit",
        "`src/a.ts:30` · ⚡ Performance",
        "Body of List without a limit",
        "**🔧 Fix**\n\nFix of List without a limit",
        `<!-- kerpeten:summary v1 head=${head} -->`,
      ].join("\n\n"),
    );

    expect(result.out).toContain(
      "extra review performance: completed, findings: 3 (inline 1, summary 1, not_valid 1)\nextra review tenant-isolation: completed, findings: 0\nfindings: 4",
    );

    expect(result.out).toContain("- src/a.ts:3-3 [performance] [performance] Query in a loop\n  verdict valid, action");
    expect(result.out).toContain("  verdict not_valid, action stored\n");
  });

  test("the reviewer gets the text of the user as it is, then the part of Kerpeten, and nothing of the other reviews", async () => {
    const { dir, base, head } = repo(BOTH);

    const result = await run(dir, {
      bin: bin(head, base),
      reviewer: [...savedFindings([finding(2, "Normal defect")]), NOTHING_HELD],
      judge: verdicts(labels),
      extraReviewer: [...savedFindings([finding(3, "Query in a loop")]), { text: "Done" }],
      extraJudge: [...verdicts(verdict("valid")), NOTHING_MERGED],
    });

    const [reviewer, , extra] = result.calls;
    const fixed = prompts.render("reviewer", "extra-v1", { comment_language: "en" });

    expect(system(extra?.[0])).toBe(`${PROMPT}\n\n${fixed}`);
    expect(system(extra?.[2])).toBe(`You review only tenant isolation.\n\n${fixed}`);
    expect(promptText(extra?.[0])).not.toContain("Normal defect");
    expect(promptText(extra?.[2])).not.toContain("Query in a loop");

    const withoutSystem = (call: LanguageModelV4CallOptions | undefined) => ({
      prompt: call?.prompt.filter((message) => message.role !== "system"),
      tools: call?.tools,
    });

    expect(requests([withoutSystem(extra?.[0]) as LanguageModelV4CallOptions])).toBe(
      requests([withoutSystem(reviewer?.[0]) as LanguageModelV4CallOptions]),
    );
  });

  test("the judge gets the flag and the request with an extra finding, and neither with a normal one", async () => {
    const { dir, base, head } = repo();

    const result = await run(dir, {
      bin: bin(head, base),
      reviewer: [...savedFindings([finding(2, "Normal defect")]), NOTHING_HELD],
      judge: verdicts(labels),
      extraReviewer: savedFindings([finding(3, "Query in a loop")]),
      extraJudge: [...verdicts(labels), ...verdicts(verdict("valid")), NOTHING_MERGED],
    });

    const [, judge, , extraJudge] = result.calls;

    expect(system(judge?.[0])).toBe(prompts.render("judge", "v19", { comment_language: "en" }));
    expect(promptText(judge?.[0])).not.toContain("extra_review");
    expect(promptText(judge?.[0])).not.toContain("performance");

    expect(system(extraJudge?.[0])).toBe(prompts.render("judge", "extra-v1", { comment_language: "en" }));

    const asked = promptText(extraJudge?.[0]);

    expect(asked).toMatch(/BEGIN DATA request \S+ ===\\nYou review only performance\. Leave \{\{x\}\}/);
    expect(asked).toMatch(/BEGIN DATA finding \S+ ===\\nextra_review: performance\\nfile: src\/a\.ts/);
    expect(asked).not.toContain("Fix of Query in a loop");

    expect(extraJudge).toHaveLength(3);
    expect(promptText(extraJudge?.[1])).toContain("Unrecognized keys: ");
    expect(result.out).toContain("extra review performance: completed, findings: 1 (inline 1)");
  });

  test("the normal review sends the same requests and gives the same findings with and without the key", async () => {
    const script = {
      reviewer: [...savedFindings([finding(2, "One"), finding(3, "Two"), finding(5, "Three")]), NOTHING_HELD],
      judge: [merged(1, [2]), ...verdicts(labels, hidden)],
      argv: ["review", "--mr", "12", "--json"],
    };

    const without = repo("");
    const off = await run(without.dir, { ...script, bin: bin(without.head, without.base) });
    const withKey = repo();

    const on = await run(withKey.dir, {
      ...script,
      bin: bin(withKey.head, withKey.base),
      extraReviewer: savedFindings([finding(3, "Same as one")]),
      extraJudge: [...verdicts(verdict("valid")), merged(2, [1])],
    });

    expect(off.created).toBe(2);
    expect(off.json()).not.toHaveProperty("extra_reviews");
    expect(on.created).toBe(4);
    expect(requests(on.calls[0])).toBe(requests(off.calls[0]));
    expect(requests(on.calls[1])).toBe(requests(off.calls[1]));
    expect(on.json().findings.slice(0, 2)).toEqual(off.json().findings);
    expect(on.json().findings[0].title).toBe("MERGED");
  });

  test("a defect a shown normal finding names is not written again, one whose normal finding is hidden is", async () => {
    const { dir, base, head } = repo();
    const github = bin(head, base);

    const result = await run(dir, {
      bin: github,
      reviewer: [...savedFindings([finding(2, "Shown"), finding(5, "Hidden")]), NOTHING_HELD],
      judge: [NOTHING_MERGED, ...verdicts(labels, hidden)],
      extraReviewer: savedFindings([finding(3, "Shown again"), finding(6, "Hidden again")]),
      extraJudge: [...verdicts(verdict("valid"), verdict("valid")), merged(2, [1])],
      argv: ["review", "--mr", "12", "--json"],
    });

    expect(lineComments(github).map((comment) => comment.split("\n\n")[1])).toEqual(["**Shown**", "**Hidden again**"]);
    expect(promptText(result.calls[3]?.at(-1))).not.toContain("title: Hidden\\n");

    expect(result.json().extra_reviews).toEqual([
      {
        name: "performance",
        status: "completed",
        findings: 2,
        counts: {
          inline: 1,
          summary: 0,
          already_written: 0,
          known: 0,
          same_defect: 1,
          not_valid: 0,
          unjudged: 0,
          not_written: 0,
        },
      },
    ]);

    expect(result.json().findings[2]).toEqual({
      ...finding(3, "Shown again"),
      fingerprint: expect.any(String),
      extra_review: "performance",
      verdict: "valid",
      rationale: "it is valid",
      action: "stored",
      duplicate_of: { file: "src/a.ts", start_line: 2, end_line: 2, title: "Shown" },
    });

    expect(summaryOf(github)).toContain(
      "Extra review `performance`: 1 line comment, 1 left out because another finding names the same defect.",
    );
  });

  test("between two extra reviews the first of the configuration wins, but only with a valid finding", async () => {
    const { dir } = repo(BOTH);

    const review = (first: string) =>
      run(dir, {
        argv: ["review", "--dry-run", "--base", "main", "--json"],
        extraReviewer: [...savedFindings([finding(3, "First")]), ...savedFindings([finding(3, "Second")])],
        extraJudge: [
          ...verdicts(verdict(first), verdict("valid")),
          ...(first === "valid" ? [merged(2, [1])] : [NOTHING_MERGED]),
        ],
      });

    const both = (await review("valid")).json().findings;

    expect(both.map((entry: { title: string; action: string }) => `${entry.title} ${entry.action}`)).toEqual([
      "First inline",
      "Second stored",
    ]);

    expect(both[1].duplicate_of).toMatchObject({ title: "First", extra_review: "performance" });

    const one = (await review("not_valid")).json().findings;

    expect(one.map((entry: { title: string; action: string }) => `${entry.title} ${entry.action}`)).toEqual([
      "First stored",
      "Second inline",
    ]);
  });

  test("the same finding is written once although the check for the same defect gave no answer", async () => {
    const { dir, base, head } = repo();
    const github = bin(head, base);

    await run(dir, {
      bin: github,
      reviewer: [...savedFindings([finding(2, "Normal")]), NOTHING_HELD],
      judge: verdicts(labels),
      extraReviewer: savedFindings([finding(2, "Extra")]),
      extraJudge: [...verdicts(verdict("valid")), { text: "no answer" }],
    });

    expect(lineComments(github).map((comment) => comment.split("\n\n")[1])).toEqual(["**Normal**"]);
  });

  test("the limits hold for the normal findings and for the extra review separately", async () => {
    const { dir, base, head } = repo(`${PERFORMANCE}limits: { max_inline_comments: 1, max_summary_comments: 1 }\n`);
    const github = bin(head, base);

    await run(dir, {
      bin: github,
      reviewer: [...savedFindings([finding(2, "N1"), finding(3, "N2"), finding(4, "N3")]), NOTHING_HELD],
      judge: [NOTHING_MERGED, ...verdicts(labels, labels, labels)],
      extraReviewer: savedFindings([finding(5, "E1"), finding(6, "E2"), finding(7, "E3")]),
      extraJudge: [...verdicts(verdict("valid"), verdict("valid"), verdict("valid")), NOTHING_MERGED],
    });

    expect(lineComments(github).map((comment) => comment.split("\n\n")[1])).toEqual(["**N1**", "**E1**"]);

    const summary = summaryOf(github);

    expect([...summary.matchAll(/^### (.*)$/gm)].map((match) => match[1])).toEqual(["🔴 P0 · N2", "performance · E2"]);
    expect(summary).toContain("Extra review `performance`: 1 line comment, 1 in this summary, 1 not written.");
    expect(summary).toContain("Findings left out of the summary by the summary comment limit: 2.");
  });

  test("extra findings that point at no real line or at too many lines are counted in the output", async () => {
    const { dir, base, head } = repo(PERFORMANCE, { "src/a.ts": `${[...LINES, ...LINES].join("\n")}\n` });

    const result = await run(dir, {
      bin: bin(head, base),
      extraReviewer: savedFindings([{ ...finding(1, "Too long"), end_line: 80 }, finding(500, "No such line")]),
      extraJudge: verdicts(verdict("valid")),
    });

    expect(result.out).toContain("dropped: line_outside 1");
    expect(result.out).toContain("clipped to 50 lines: 1");
  });

  test("a line comment the platform refuses goes to the summary, within the limit of its own review", async () => {
    const { dir, base, head } = repo(`${PERFORMANCE}limits: { max_summary_comments: 1 }\n`);
    const github = bin(head, base, { refusedLines: [2, 3] });

    const result = await run(dir, {
      bin: github,
      reviewer: [...savedFindings([finding(2, "Normal")]), NOTHING_HELD],
      judge: verdicts(labels),
      extraReviewer: savedFindings([finding(3, "Extra")]),
      extraJudge: [...verdicts(verdict("valid")), NOTHING_MERGED],
    });

    expect(result.code).toBe(ExitCode.OK);
    expect(lineComments(github)).toEqual([]);
    expect(summaryOf(github)).toContain("### 🔴 P0 · Normal");
    expect(summaryOf(github)).toContain("### performance · Extra");
    expect(summaryOf(github)).toContain("Extra review `performance`: 1 in this summary.");
  });

  test("judge sessions side by side get the flag and the request too", async () => {
    const { dir } = repo(`${BOTH}limits: { max_judge_parallel: 2 }\n`);

    const result = await run(dir, {
      argv: ["review", "--dry-run", "--base", "main", "--json"],
      extraReviewer: [...savedFindings([finding(3, "First")]), ...savedFindings([finding(4, "Second")])],
      extraJudge: [
        { toolCalls: [submitVerdict(verdict("valid"))] },
        { toolCalls: [submitVerdict(verdict("valid"))] },
        NOTHING_MERGED,
      ],
    });

    const asked = (result.calls[3] ?? []).slice(0, 2).map((call) => promptText(call));

    expect(asked[0]).toContain("extra_review: performance\\n");
    expect(asked[0]).toContain("You review only performance.");
    expect(asked[1]).toContain("extra_review: tenant-isolation\\n");
    expect(asked[1]).toContain("You review only tenant isolation.");
    expect(result.json().findings).toMatchObject([{ verdict: "valid" }, { verdict: "valid" }]);
  });

  test("each extra review gets every part of the diff, and the judge the part of its finding", async () => {
    const filler = `// ${"x".repeat(96)}\n`.repeat(3000);

    const { dir } = repo(`${PERFORMANCE}limits: { max_reviewer_parallel: 1 }\n`, {
      "src/b.ts": filler,
      "src/c.ts": filler,
    });

    const result = await run(dir, {
      argv: ["review", "--dry-run", "--base", "main", "--json"],
      reviewer: [{ text: "Done" }, { text: "Done" }],
      extraReviewer: [
        { text: "Done" },
        { toolCalls: [saveFinding({ ...finding(1, "In part two"), file: "src/c.ts" })] },
        { text: "Done" },
      ],
      extraJudge: verdicts(verdict("valid")),
    });

    expect(result.json().parts).toHaveLength(2);
    expect(promptText(result.calls[2]?.[0])).toContain("This is part 1 of 2");
    expect(promptText(result.calls[2]?.[1])).toContain("This is part 2 of 2");
    expect(promptText(result.calls[3]?.[0])).toContain("The finding comes from part 2 of 2");
    expect(result.json().findings).toMatchObject([{ title: "In part two", verdict: "valid", action: "inline" }]);
  });
});

describe("a later run with extra_reviews", () => {
  const first = {
    extraReviewer: savedFindings([finding(3, "Query in a loop", "performance")]),
    extraJudge: verdicts(verdict("valid")),
  };

  test("reviews only the new commits and does not write a comment again", async () => {
    const { dir, base, head } = repo();
    const github = bin(head, base);

    await run(dir, { ...first, bin: github });

    write(dir, { "src/new.ts": "export const fresh = 1;\n" });

    const pushed = commit(dir, "add new");

    pushToGitHub(github, pushed);

    const second = await run(dir, { ...first, bin: github });
    const asked = promptText(second.calls[2]?.[0]);

    expect(second.out).toContain("scope: incremental");
    expect(asked).toContain("+export const fresh = 1;");
    expect(asked).not.toContain("+export const v2 = 2; // new");
    expect(asked).toContain("> **Query in a loop**");
    expect(lineComments(github)).toHaveLength(1);
    expect(second.out).toContain("extra review performance: completed, findings: 1 (already_written 1)");
    expect(summaryOf(github)).toContain("Extra review `performance`: 1 that already had a line comment.");
  });

  test("leaves out a finding whose comment has a 👎, before the judge", async () => {
    const { dir, base, head } = repo();
    const github = bin(head, base);

    await run(dir, { ...first, bin: github });

    thumbsDownOnGitHub(github, gitHub(github).lineComments[0]?.id ?? 0, "ada");

    const second = await run(dir, {
      ...first,
      extraJudge: [],
      bin: github,
      argv: ["review", "--mr", "12", "--full", "--json"],
    });

    expect(second.code).toBe(ExitCode.OK);
    expect(second.calls[3]).toEqual([]);

    expect(second.json().findings).toMatchObject([
      { title: "Query in a loop", extra_review: "performance", action: "suppressed_known" },
    ]);

    expect(summaryOf(github)).toContain("1 left out because an earlier line comment has a 👎.");
  });
});

describe("an extra review that does not end well", () => {
  const normal = {
    reviewer: [...savedFindings([finding(2, "Normal defect")]), NOTHING_HELD],
    judge: verdicts(labels),
  };

  test("a reviewer that fails keeps the normal findings and the next extra review, and holds the reviewed mark", async () => {
    const { dir, base, head } = repo(BOTH);
    const github = bin(head, base);

    const result = await run(dir, {
      ...normal,
      bin: github,
      extraReviewer: [{ error: new Error("the model is away") }, ...savedFindings([finding(4, "Cache key")])],
      extraJudge: [...verdicts(verdict("valid")), NOTHING_MERGED],
    });

    expect(result.code).toBe(ExitCode.OK);
    expect(lineComments(github)).toHaveLength(2);

    expect(summaryOf(github)).toContain(
      "⚠️ **Partial review:** the extra review `performance` failed (`model_error`), so its findings are missing.\n\nExtra review `tenant-isolation`: 1 line comment.",
    );

    expect(summaryOf(github)).toEndWith(`<!-- kerpeten:summary v1 head=${base} -->`);
    expect(result.err).toContain("failed extra review performance (model_error): the model is away");

    expect(result.out).toContain(
      "extra review performance: failed (reviewer model_error; the model is away), findings: 0",
    );
  });

  test("a reviewer out of time keeps what it found", async () => {
    const { dir, base, head } = repo();
    const github = bin(head, base);
    let time = 0;

    const result = await run(dir, {
      ...normal,
      bin: github,
      now: () => time,
      extraReviewer: [
        {
          get toolCalls() {
            time = 60 * 60_000;

            return [saveFinding(finding(3, "Query in a loop"))];
          },
        },
      ],
      extraJudge: [...verdicts(verdict("valid")), NOTHING_MERGED],
    });

    expect(result.code).toBe(ExitCode.OK);
    expect(result.out).toContain("extra review performance: partial (reviewer time_budget), findings: 1 (inline 1)");
    expect(summaryOf(github)).toContain("the extra review `performance` was not complete (`time_budget`)");
    expect(lineComments(github)).toHaveLength(2);
  });

  test("the tool call limit holds for the extra review on its own and makes it partial", async () => {
    const { dir, base, head } = repo(`${PERFORMANCE}limits: { max_tool_calls: 1 }\n`);
    const github = bin(head, base);
    const list = { name: "list_dir", input: { path: "." } };

    const result = await run(dir, {
      ...normal,
      reviewer: [{ toolCalls: [list, saveFinding(finding(2, "Normal defect"))] }, { text: "Done" }, NOTHING_HELD],
      bin: github,
      extraReviewer: [{ toolCalls: [list, list, saveFinding(finding(3, "Query in a loop"))] }, { text: "Done" }],
      extraJudge: [...verdicts(verdict("valid")), NOTHING_MERGED],
    });

    expect(result.out).toContain(
      "extra review performance: partial (reviewer tool_call_budget), findings: 1 (inline 1)",
    );

    expect(result.err).toContain("partial extra review performance (tool_call_budget)");

    expect(summaryOf(github)).toContain(
      "⚠️ **Partial review:** the extra review `performance` was not complete (`tool_call_budget`), so it may have missed findings.\n\nExtra review `performance`: 1 line comment.",
    );

    expect(summaryOf(github)).toEndWith(`head=${base} -->`);
  });

  test("a judge that fails leaves the findings unjudged, unwritten and named", async () => {
    const { dir, base, head } = repo();
    const github = bin(head, base);

    const result = await run(dir, {
      ...normal,
      bin: github,
      extraReviewer: savedFindings([finding(3, "Query in a loop")]),
      extraJudge: [{ error: new Error("the judge is away") }],
      argv: ["review", "--mr", "12", "--json"],
    });

    expect(result.code).toBe(ExitCode.OK);
    expect(lineComments(github)).toHaveLength(1);

    expect(result.json().extra_reviews).toMatchObject([
      { name: "performance", status: "partial", judge_reason: "model_error", findings: 1, counts: { unjudged: 1 } },
    ]);

    expect(result.json().findings[1]).toMatchObject({
      extra_review: "performance",
      judge_error: expect.stringContaining("the judge is away"),
      action: "stored",
    });

    expect(summaryOf(github)).toContain(
      "⚠️ **Partial review:** findings of the extra review `performance` that could not be checked, so they are not written here: 1 (`model_error`). The output of the review run lists them.",
    );

    expect(summaryOf(github)).toEndWith(`head=${base} -->`);
  });

  test("an extra review of the heavy profile has no follow-up", async () => {
    const { dir } = repo();

    write(dir, {
      ".kerpeten.yml": `${MODELS.replace("m-reviewer", "m-reviewer, profile: heavy")}${PERFORMANCE}`,
    });

    commit(dir, "heavy");
    sh(dir, ["branch", "-f", "main", "HEAD"]);
    write(dir, { "src/b.ts": "export const b = 1;\n" });
    commit(dir, "b");

    const result = await run(dir, {
      argv: ["review", "--dry-run", "--base", "main", "--json"],
      reviewer: [{ text: "Done" }, { text: "Done" }, { text: "Done" }],
      extraReviewer: [{ text: "Done" }],
    });

    expect(result.calls[0]).toHaveLength(3);
    expect(result.calls[2]).toHaveLength(1);
    expect(result.json().extra_reviews).toMatchObject([{ name: "performance", status: "completed" }]);
  });

  test("a normal review that fails starts no extra review", async () => {
    const { dir } = repo();

    const result = await run(dir, {
      argv: ["review", "--dry-run", "--base", "main"],
      reviewer: [{ error: new Error("no model") }],
    });

    expect(result.code).toBe(ExitCode.FAILED);
    expect(result.calls[2]).toEqual([]);
  });
});
