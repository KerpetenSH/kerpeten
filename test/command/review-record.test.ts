import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ExitCode } from "@kerpetensh/harness-kit";
import { FindingFingerprint } from "../../src/layer/finding/FindingFingerprint.ts";
import { component } from "../harnesses/harnesses-utils.ts";
import { readKnown, savedFindings } from "../test-utils.ts";
import { contractProblems } from "../workflow/run-record/run-record-utils.ts";
import { backend, cleanUp, DIV, finding, REVIEW, reported, review, TOKEN, tempDir } from "./command-utils.ts";

const PRINT = (await component(FindingFingerprint, [FindingFingerprint])).of("src/a.ts", "bug", [DIV]);

afterEach(cleanUp);

describe("the record of a review that writes its comments", () => {
  test("is kept in the user's config directory, also without a backend, and fits the contract", async () => {
    const result = await review(REVIEW);

    expect(result.code).toBe(ExitCode.OK);
    expect(result.files).toHaveLength(1);
    expect(reported(result.err)).toEqual([]);
    expect(result.err).toContain('"run record not sent" command=review');

    const [file = ""] = result.files;
    const record = JSON.parse(readFileSync(file, "utf8"));

    expect(file).toEndWith(`/${record.run_id}.json`);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(contractProblems(record)).toEqual([]);

    expect(record).toMatchObject({
      identity: { platform: { kind: "github", host: "github.com" }, mr: 12 },
      base_sha: result.base,
      head_sha: result.head,
      review_scope: "full",
      partial: false,
      prompt_versions: { reviewer: "normal-v1", judge: "v19" },
      findings: [{ title: "Division by zero", action: "inline", comment_ref: "github:review_comment/9002" }],
    });

    expect(record.usage.map((entry: { role: string }) => entry.role)).toContain("judge");
    expect(result.status).toBe("");
  });

  test("goes to the backend as it was kept, with a token that no log line and no model sees", async () => {
    const { url, requests } = backend(201);
    const result = await review(REVIEW, { KERPETEN_BACKEND_URL: url, KERPETEN_BACKEND_TOKEN: TOKEN });

    expect(result.code).toBe(ExitCode.OK);
    expect(requests).toEqual([{ authorization: `Bearer ${TOKEN}`, body: readFileSync(result.files[0] ?? "", "utf8") }]);
    expect(result.err).toContain(`"run record sent" command=review`);
    expect(`${result.out}\n${result.err}\n${result.prompts}`).not.toContain(TOKEN);
  });

  test("stays in its file when the backend refuses it: one line says why and the review ends as before", async () => {
    const { url } = backend(400);
    const result = await review(REVIEW, { KERPETEN_BACKEND_URL: url, KERPETEN_BACKEND_TOKEN: TOKEN });

    expect(result.code).toBe(ExitCode.OK);
    expect(result.comments).toBe(1);
    expect(result.files).toHaveLength(1);

    expect(reported(result.err)).toEqual([
      expect.stringMatching(
        /^kerpeten review: the run record \S+ was not sent to the backend: HTTP 400: invalid_payload$/,
      ),
    ]);
  });

  test("is still sent when it cannot be kept", async () => {
    const { url, requests } = backend(201);
    const blocked = join(tempDir(), "file");

    writeFileSync(blocked, "");

    const env = { KERPETEN_BACKEND_URL: url, KERPETEN_BACKEND_TOKEN: TOKEN, XDG_CONFIG_HOME: blocked };
    const unkept = await review(REVIEW, env);

    expect(unkept.code).toBe(ExitCode.OK);
    expect(requests).toHaveLength(1);
    expect(reported(unkept.err)).toEqual([expect.stringContaining("the run record was not written to a file: ")]);
  });

  test("is not made for a dry run", async () => {
    const { url, requests } = backend(201);

    const result = await review([...REVIEW, "--dry-run"], {
      KERPETEN_BACKEND_URL: url,
      KERPETEN_BACKEND_TOKEN: TOKEN,
    });

    expect(result.code).toBe(ExitCode.OK);
    expect(result.files).toEqual([]);
    expect(requests).toEqual([]);
  });
});

describe("the known findings of the project", () => {
  const remembered = {
    fingerprint: PRINT,
    title: "Division by zero",
    file: "src/a.ts",
    reason: "the form refuses 0",
    marked_by: "ada",
    marked_at: "2026-12-01T10:00:00.000Z",
    source: { mr: 7 },
  };

  const elsewhere = { ...remembered, fingerprint: "e".repeat(64), title: "Not in this change", file: "src/old.ts" };

  const reworded = { ...finding, start_line: 1, end_line: 1, title: "The quotient can be Infinity" };

  function env(url: string) {
    return { KERPETEN_BACKEND_URL: url, KERPETEN_BACKEND_TOKEN: TOKEN };
  }

  test("reach the reviewer for the changed files, and the same finding is neither judged nor written", async () => {
    const { url, contexts, requests } = backend(201, {
      status: 200,
      body: { known: [remembered, elsewhere], truncated: false },
    });

    const result = await review(REVIEW, env(url), [readKnown("src/a.ts"), ...savedFindings([finding])]);

    expect(result.code).toBe(ExitCode.OK);

    expect(contexts).toEqual([
      {
        identity: { platform: { kind: "github", host: "github.com" }, project: { id: "4242" }, mr: 12 },
        changed_files: ["src/a.ts"],
      },
    ]);

    expect(result.reviewerPrompts[0]).toContain("- src/a.ts: 1");
    expect(result.reviewerPrompts[1]).toContain("Division by zero (marked as not a defect: the form refuses 0)");
    expect(result.prompts).not.toContain("Not in this change");
    expect(result.judgeCalls).toBe(0);
    expect(result.comments).toBe(0);
    expect(result.out).toContain("  not judged, action suppressed_known, known from an earlier merge request");

    const [stored] = JSON.parse(requests[0]?.body ?? "").findings;

    expect(stored).toMatchObject({ action: "suppressed_known", fingerprint: PRINT });
    expect(stored).not.toHaveProperty("comment_ref");
  });

  test("have to be read before the reviewer writes another finding on the file", async () => {
    const { url } = backend(201, { status: 200, body: { known: [remembered], truncated: false } });
    const once = await review(REVIEW, env(url), savedFindings([reworded]));

    expect(once.comments).toBe(0);
    expect(once.err).toContain("refused=1");
    expect(once.reviewerPrompts[1]).toContain("the form refuses 0");
  });

  test("are read for a dry run too, and not without a backend or a merge request", async () => {
    const { url, contexts } = backend(201, { status: 200, body: { known: [remembered], truncated: false } });
    const dry = await review([...REVIEW, "--dry-run"], env(url), [readKnown("src/a.ts"), ...savedFindings([finding])]);

    expect(contexts).toHaveLength(1);
    expect(dry.out).toContain("action suppressed_known");

    await review(["review", "--dry-run", "--base", "HEAD~1"], env(url));

    const without = await review(REVIEW);

    expect(contexts).toHaveLength(1);
    expect(without.comments).toBe(1);
    expect(without.out).not.toContain("known findings: ");
  });

  test("that cannot be read stop the review before any model is called: its result would not reach the backend", async () => {
    const failing = backend(201, { status: 403, body: { code: "forbidden" } });
    const refused = await review(REVIEW, env(failing.url));

    expect(refused.code).toBe(ExitCode.FAILED);
    expect(refused.reviewerPrompts).toEqual([]);
    expect(refused.comments).toBe(0);
    expect(refused.files).toEqual([]);
    expect(failing.requests).toEqual([]);

    expect(reported(refused.err)).toEqual([
      `kerpeten review: the backend at ${failing.url} cannot be used, so the review did not start and no model was called: HTTP 403: forbidden; check its address and token and run again, or unset both to review without a backend`,
    ]);

    const odd = await review(REVIEW, env(backend(201, { status: 200, body: { known: [{ title: 1 }] } }).url));

    expect(odd.reviewerPrompts).toEqual([]);
    expect(odd.err).toContain("the answer is no list of known findings");

    const half = await review(REVIEW, { KERPETEN_BACKEND_URL: failing.url });

    expect(half.code).toBe(ExitCode.USAGE);
    expect(half.reviewerPrompts).toEqual([]);
    expect(half.err).toContain("KERPETEN_BACKEND_URL is set without KERPETEN_BACKEND_TOKEN; set both or none");
  });

  test("that the backend cut are used, and the output says that there are more", async () => {
    const { url } = backend(201, { status: 200, body: { known: [elsewhere], truncated: true } });
    const cut = await review([...REVIEW, "--json"], env(url));

    expect(cut.comments).toBe(1);

    expect(JSON.parse(cut.out).known_findings_problem).toBe("the backend gave only the first 1; the project has more");
  });
});
