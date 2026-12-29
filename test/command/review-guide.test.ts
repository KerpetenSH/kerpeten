import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ExitCode } from "@kerpetensh/harness-kit";
import { runKerpeten } from "../../src/app/app-utils.ts";
import { commit, sh, tempRepo, write } from "../capability/git/git-utils.ts";
import {
  fakeCli,
  fakeGitHub,
  GITHUB_ORIGIN,
  gitHub,
  gitHubWrites,
  pullJson,
  pushToGitHub,
  thumbsDownOnGitHub,
} from "../capability/platform/platform-utils.ts";
import { mockClient, mockReviewer, promptText, readKnown, savedFindings, submittedVerdict } from "../test-utils.ts";

const KIMI_URL = "https://api.kimi.com/coding/v1";

const ENV = { KERPETEN_TRUSTED_ENDPOINTS: `KIMI_API_KEY=${KIMI_URL}`, KIMI_API_KEY: "sk-test-secret-value-123" };

const MODELS = `models:
  reviewer: { provider: anthropic, model: k3.1-pro, base_url: "${KIMI_URL}", api_key_env: KIMI_API_KEY, max_output_tokens: 3000 }
  judge: { provider: anthropic, model: k3.1-judge, base_url: "${KIMI_URL}", api_key_env: KIMI_API_KEY, max_output_tokens: 2000 }
`;

const GUIDE_ON = `${MODELS}guide: { enabled: true }\n`;

const finding = {
  file: "src/a.ts",
  start_line: 2,
  end_line: 2,
  category: "bug",
  title: "Division by zero",
  body: "y can be 0",
  fix: "Throw when y is 0.",
  evidence: [{ location: "src/a.ts:2", note: "no guard" }],
};

const labels = {
  impact: "broken_core",
  trigger: "normal",
  fix_effort: "easy",
  verdict: "verified",
  origin: "introduced",
  rationale: "y is never checked",
  evidence: [{ location: "src/a.ts:2" }],
};

const GUIDE = {
  summary: "Adds a division helper and the route that calls it.",
  stages: [
    { name: "route", status: "new" },
    { name: "division helper", status: "changed" },
  ],
  stops: [
    { title: "The route", files: ["src/route.ts"], check: "What it divides by.", depth: "careful" },
    { title: "The helper", files: ["src/a.ts"], check: "The zero case.", depth: "normal" },
  ],
};

const LATER_GUIDE = {
  ...GUIDE,
  stops: [...GUIDE.stops, { title: "The remainder", files: ["src/b.ts"], check: "The zero case.", depth: "skim" }],
};

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function written(value: unknown): Parameters<typeof mockClient>[0] {
  return [{ toolCalls: [{ name: "write_note", input: { key: "guide", value } }] }];
}

function repo(config = GUIDE_ON): { dir: string; base: string; head: string } {
  const dir = tempRepo("kerpeten-cli-guide-repo-");

  dirs.push(dir);
  sh(dir, ["remote", "add", "origin", GITHUB_ORIGIN]);
  write(dir, { "src/a.ts": "export const a = 1;\n", "bun.lock": "{}\n", ".kerpeten.yml": config });

  const base = commit(dir, "base");

  sh(dir, ["checkout", "-q", "-b", "feature", base]);

  write(dir, {
    "src/a.ts": "export const a = 1;\nexport const div = (x: number, y: number) => x / y;\n",
    "src/route.ts": 'import { div } from "./a.ts";\nexport const route = (y: number) => div(1, y);\n',
    "bun.lock": '{ "lockfileVersion": 1 }\n',
  });

  return { dir, base, head: commit(dir, "add div") };
}

async function run(
  cwd: string,
  argv: string[],
  options: {
    head?: string;
    base?: string;
    bin?: string;
    review?: Parameters<typeof mockClient>[0];
    judge?: Parameters<typeof mockClient>[0];
    guide?: Parameters<typeof mockClient>[0];
  } = {},
) {
  const out: string[] = [];
  const err: string[] = [];
  const reviewer = mockReviewer(options.review ?? savedFindings([finding]));
  const judge = mockClient(options.judge ?? submittedVerdict(labels));
  const guide = mockClient(options.guide ?? written(GUIDE));
  const clients = [reviewer.client, judge.client, guide.client];
  let created = 0;
  let bin = options.bin;

  if (bin === undefined) {
    bin = mkdtempSync(join(tmpdir(), "kerpeten-cli-guide-"));
    dirs.push(bin);

    fakeGitHub(bin, {
      pull: pullJson({
        ...(options.head === undefined ? {} : { headSha: options.head }),
        ...(options.base === undefined ? {} : { baseSha: options.base }),
      }),
    });

    fakeCli(bin, "glab", {});
  }

  const code = await runKerpeten(
    {
      io: { out: (line) => out.push(line), err: (line) => err.push(line) },
      env: { ...ENV, HOME: bin, PATH: `${bin}:${process.env.PATH ?? ""}` },
      cwd,
      now: () => 0,
      createClient: () => {
        const client = clients[created++];

        if (client === undefined) throw new Error("a fourth model client was made");

        return client;
      },
    },
    argv,
  );

  return {
    code,
    out: out.join("\n"),
    lines: out,
    err: err.join("\n"),
    bin,
    clients: created,
    reviewerCalls: reviewer.calls,
    guideCalls: guide.calls,
  };
}

function guideComments(bin: string) {
  return gitHub(bin).conversation.filter((comment) => comment.body.includes("<!-- kerpeten:guide v1"));
}

describe("kerpeten review --mr with the guide on", () => {
  test("a full review writes one guide comment of its own after the summary: summary, flow, ordered stops with check, depth and findings, the mechanical files apart, and the commit it describes", async () => {
    const { dir, base, head } = repo();
    const result = await run(dir, ["review", "--mr", "12"], { head, base });

    expect(result.code).toBe(ExitCode.OK);
    expect(result.clients).toBe(3);
    expect(result.guideCalls.length).toBe(1);

    const prompt = promptText(result.guideCalls[0]);

    expect(prompt).toContain("+export const route = (y: number) => div(1, y);");
    expect(prompt).toContain("src/a.ts:2-2 P");
    expect(prompt).toContain("score");

    const conversation = gitHub(result.bin).conversation;

    expect(conversation.length).toBe(2);
    expect(conversation[0]?.body).toEndWith(`<!-- kerpeten:summary v1 head=${head} -->`);

    const [guide] = guideComments(result.bin);
    const body = guide?.body ?? "";

    expect(body).toStartWith(
      [
        "## Kerpeten review guide",
        `This guide describes commit ${head}. Commits after it are not in it; the next review of the whole change writes it again.`,
        "Adds a division helper and the route that calls it.",
        "**Flow of the change**\n\n1. route · 🆕 new\n2. division helper · ✏️ changed",
        "---",
        "### 1. The route · 🔍 read carefully",
        "**Files:** `src/route.ts`",
        "**Check:** What it divides by.",
        "---",
        "### 2. The helper · 👀 read normally",
        "**Files:** `src/a.ts`",
        "**Check:** The zero case.",
        "**Findings of the review here:**",
      ].join("\n\n"),
    );

    expect(body).toMatch(/\n- 🔴 P\d · score \d+ · `src\/a\.ts:2` · Division by zero\n/);

    expect(body).toContain(
      [
        "### Not needing a read",
        "The review left these changed files out by its rules, so they are in no stop:",
        "- `bun.lock` (lockfile)",
      ].join("\n\n"),
    );

    expect(body).toContain("It never says a file is safe");
    expect(body).toEndWith(`<!-- kerpeten:guide v1 head=${head} -->`);
    expect(result.lines).toContain(`guide: of commit ${head.slice(0, 12)}; later commits are not in it`);
    expect(result.lines).toContain("  stop 1: The route [careful]");
    expect(result.lines).toContain(`  guide comment github:issue_comment/${guide?.id}`);
  });

  test("a guide that leaves a changed file out is no guide: the output says which file, the review's comments are written and no guide comment is", async () => {
    const { dir, base, head } = repo();
    const missing = { ...GUIDE, stops: [GUIDE.stops[0]] };

    const result = await run(dir, ["review", "--mr", "12", "--json"], {
      head,
      base,
      guide: [...written(missing), { text: "Done." }],
    });

    expect(result.code).toBe(ExitCode.OK);

    const printed = JSON.parse(result.out);

    expect(printed.guide).toEqual({
      skipped:
        "the guide model ended without a guide that holds every changed file in exactly one stop: changed files in no stop: src/a.ts",
    });

    expect(printed.findings).toMatchObject([{ title: "Division by zero", action: "inline" }]);

    const state = gitHub(result.bin);

    expect(state.lineComments.map((comment) => [comment.path, comment.line])).toEqual([["src/a.ts", 2]]);
    expect(state.lineComments[0]?.body).toContain("Division by zero");
    expect(state.conversation.length).toBe(1);
    expect(state.conversation[0]?.body).toEndWith(`<!-- kerpeten:summary v1 head=${head} -->`);
    expect(guideComments(result.bin)).toEqual([]);
    expect(printed.usage.map((entry: { role: string }) => entry.role)).toEqual(["reviewer", "judge", "judge", "guide"]);
  });

  test("a review of the later commits calls no guide model and leaves the guide comment; the next full review updates the same comment", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });
    const [before] = guideComments(first.bin);

    write(dir, { "src/b.ts": "export const mod = (x: number, y: number) => x % y;\n" });

    const pushed = commit(dir, "add mod");

    pushToGitHub(first.bin, pushed);

    const later = await run(dir, ["review", "--mr", "12"], { bin: first.bin, review: savedFindings([]) });

    expect(later.code).toBe(ExitCode.OK);
    expect(later.guideCalls.length).toBe(0);
    expect(later.lines.at(-4)).toMatch(/^guide: not written \(this review covers only the commits after /);
    expect(guideComments(first.bin)).toEqual([before as NonNullable<typeof before>]);

    const full = await run(dir, ["review", "--mr", "12", "--full"], {
      bin: first.bin,
      review: savedFindings([]),
      guide: written(LATER_GUIDE),
    });

    expect(full.code).toBe(ExitCode.OK);
    expect(full.guideCalls.length).toBe(1);

    const after = guideComments(first.bin);

    expect(after.length).toBe(1);
    expect(after[0]?.id).toBe(before?.id);
    expect(after[0]?.body).toContain("### 3. The remainder · 💨 skim");
    expect(after[0]?.body).toEndWith(`<!-- kerpeten:guide v1 head=${pushed} -->`);
  });

  test("a second full review leaves the guide comment out of the reviewer's comments, gives the guide model no comments, and puts a finding known from a thumbs-down under no stop", async () => {
    const { dir, base, head } = repo();
    const first = await run(dir, ["review", "--mr", "12"], { head, base });
    const [lineComment] = gitHub(first.bin).lineComments;

    expect(guideComments(first.bin).length).toBe(1);

    thumbsDownOnGitHub(first.bin, lineComment?.id ?? 0, "ada");

    const route = {
      ...finding,
      file: "src/route.ts",
      title: "Route divides by its input",
      evidence: [{ location: "src/route.ts:2", note: "y comes from the caller" }],
    };

    const second = await run(dir, ["review", "--mr", "12", "--full", "--json"], {
      bin: first.bin,
      review: [readKnown("src/a.ts"), ...savedFindings([finding, route])],
    });

    expect(second.code).toBe(ExitCode.OK);

    const printed = JSON.parse(second.out);

    expect(printed.findings).toMatchObject([
      { title: "Route divides by its input", action: "inline" },
      { title: "Division by zero", action: "suppressed_known" },
    ]);

    const reviewerPrompt = promptText(second.reviewerCalls[0]);

    expect(reviewerPrompt).toContain("=== BEGIN DATA comments ");
    expect(reviewerPrompt).toContain("Division by zero");
    expect(reviewerPrompt).not.toContain("Kerpeten review guide");
    expect(reviewerPrompt).not.toContain("What it divides by.");
    expect(reviewerPrompt).not.toContain("kerpeten:guide");

    expect(second.err).toContain(
      '"merge request comments for the reviewer" command=review kerpeten=1 people=0 summaries_left_out=1 guides_left_out=1',
    );

    const guidePrompt = promptText(second.guideCalls[0]);

    expect(guidePrompt).not.toContain("BEGIN DATA comments");
    expect(guidePrompt).not.toContain("Comments on the merge request");
    expect(guidePrompt).toContain("src/route.ts:2-2 P");
    expect(guidePrompt).not.toContain("src/a.ts:2-2 P");

    const published = guidePrompt.slice(
      guidePrompt.indexOf("BEGIN DATA published-findings"),
      guidePrompt.indexOf("END DATA published-findings"),
    );

    expect(published).toContain("Route divides by its input");
    expect(published).not.toContain("Division by zero");

    expect(printed.guide.stops.flatMap((stop: { findings: { title: string }[] }) => stop.findings)).toEqual([
      expect.objectContaining({ file: "src/route.ts", title: "Route divides by its input" }),
    ]);

    expect(printed.guide.other_findings).toEqual([]);
  });

  test("the guide model is given only the findings the review publishes, never a refuted one", async () => {
    const { dir, base, head } = repo();

    const result = await run(dir, ["review", "--mr", "12", "--dry-run", "--json"], {
      head,
      base,
      judge: submittedVerdict({ ...labels, verdict: "refuted" }),
    });

    expect(result.code).toBe(ExitCode.OK);
    expect(JSON.parse(result.out).findings).toMatchObject([{ title: "Division by zero", action: "stored" }]);

    const prompt = promptText(result.guideCalls[0]);

    expect(prompt).not.toContain("Division by zero");
    expect(prompt).toContain("published-findings");
  });

  test("a dry run prints the guide and --json carries it, and nothing is written", async () => {
    const { dir, base, head } = repo();
    const text = await run(dir, ["review", "--mr", "12", "--dry-run"], { head, base });

    expect(text.code).toBe(ExitCode.OK);
    expect(text.lines).toContain(`guide: of commit ${head.slice(0, 12)}; later commits are not in it`);
    expect(text.lines).toContain("  summary Adds a division helper and the route that calls it.");
    expect(text.lines).toContain("  flow route (new) > division helper (changed)");
    expect(text.lines).toContain("    check The zero case.");
    expect(text.lines).toContain("  not needing a read: 1");
    expect(text.lines).toContain("    bun.lock (lockfile)");
    expect(gitHubWrites(text.bin)).toEqual([]);

    const json = await run(dir, ["review", "--mr", "12", "--dry-run", "--json"], { head, base });
    const printed = JSON.parse(json.out);

    expect(Object.keys(printed).slice(-2)).toEqual(["guide", "usage"]);

    expect(printed.guide).toEqual({
      head,
      summary: GUIDE.summary,
      stages: GUIDE.stages,
      stops: [
        { ...GUIDE.stops[0], findings: [] },
        {
          ...GUIDE.stops[1],
          findings: [
            {
              file: "src/a.ts",
              start_line: 2,
              end_line: 2,
              title: "Division by zero",
              priority: expect.any(String),
              score: expect.any(Number),
            },
          ],
        },
      ],
      mechanical: [{ file: "bun.lock", rule: "lockfile" }],
      not_reviewed: [],
      other_findings: [],
    });

    expect(printed.usage.at(-1)).toEqual(expect.objectContaining({ role: "guide", calls: 1 }));
    expect(gitHubWrites(json.bin)).toEqual([]);
  });

  test("a review without --mr writes no guide and says why", async () => {
    const { dir } = repo();
    const result = await run(dir, ["review", "--dry-run", "--base", "main"]);

    expect(result.code).toBe(ExitCode.OK);
    expect(result.guideCalls.length).toBe(0);
    expect(result.lines).toContain("guide: not written (a guide is written only for a merge request)");
  });
});

describe("the guide model of its own", () => {
  test("a guide model whose key goes to an endpoint that is not trusted stops the review before any model call, and the key is never printed", async () => {
    const other = "https://guide.example/v1";
    const config = `${MODELS.replace("models:\n", `models:\n  guide: { provider: anthropic, model: g, base_url: "${other}", api_key_env: KIMI_API_KEY }\n`)}guide: { enabled: true }\n`;
    const { dir, base, head } = repo(config);
    const result = await run(dir, ["review", "--mr", "12"], { head, base });

    expect(result.code).toBe(ExitCode.USAGE);
    expect(result.clients).toBe(0);

    expect(result.err).toContain(
      `.kerpeten.yml sends the guide key to an endpoint or under a key name that is not the provider default; if you trust it, add "KIMI_API_KEY=${other}" to KERPETEN_TRUSTED_ENDPOINTS`,
    );

    expect(result.err + result.out).not.toContain(ENV.KIMI_API_KEY);
    expect(gitHubWrites(result.bin)).toEqual([]);
  });
});

describe("kerpeten review --mr with the guide off", () => {
  test("makes no guide model, writes no guide comment, and prints what it printed before the guide", async () => {
    const off = repo(MODELS);
    const result = await run(off.dir, ["review", "--mr", "12", "--json"], { head: off.head, base: off.base });

    expect(result.code).toBe(ExitCode.OK);
    expect(result.clients).toBe(2);

    const printed = JSON.parse(result.out);

    expect(printed.guide).toBeUndefined();
    expect(printed.usage.map((entry: { role: string }) => entry.role)).toEqual(["reviewer", "judge", "judge"]);
    expect(guideComments(result.bin)).toEqual([]);
    expect(gitHub(result.bin).conversation.length).toBe(1);

    const set = repo(`${MODELS}guide: { enabled: false }\n`);
    const text = await run(set.dir, ["review", "--mr", "12", "--dry-run"], { head: set.head, base: set.base });
    const unset = await run(off.dir, ["review", "--mr", "12", "--dry-run"], { head: off.head, base: off.base });

    expect(text.lines.some((line) => line.startsWith("guide"))).toBe(false);
    expect(text.lines.slice(2)).toEqual(unset.lines.slice(2));
  });
});
