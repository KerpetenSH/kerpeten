import { afterEach, describe, expect, test } from "bun:test";
import { JudgeStep } from "../../../../src/workflow/review/step/JudgeStep.ts";
import { runStep } from "../../../app/app-utils.ts";
import { FakeJudgeLlm } from "../../../harnesses/judge/FakeJudgeLlm.ts";
import {
  candidates,
  cleanDirs,
  config,
  goodCandidate,
  labels,
  repoWithBranch,
  reviewComponent,
  reviewerInput,
} from "../review-utils.ts";

afterEach(cleanDirs);

function judgeLlm(): FakeJudgeLlm {
  return new FakeJudgeLlm((context) => ({ name: FakeJudgeLlm.titleOf(context), labels }));
}

describe("judge flow step", () => {
  test("adds the judge's outcome for every kept finding in their order", async () => {
    const { repo } = repoWithBranch();
    const second = { ...goodCandidate, title: "Second" };
    const judge = judgeLlm();

    const added = await runStep(await reviewComponent(JudgeStep), {
      ...(await candidates(repo, [goodCandidate, second])),
      judgeClient: judge,
    });

    expect(added.judged?.outcomes).toEqual([{ labels }, { labels }]);
    expect(added.judged?.usage.role).toBe("judge");
    expect(judge.contexts.length).toBe(1);
  });

  test("with max_judge_parallel above 1 each finding is judged in a session of its own", async () => {
    const { repo } = repoWithBranch();
    const second = { ...goodCandidate, title: "Second" };
    const judge = judgeLlm();

    const added = await runStep(await reviewComponent(JudgeStep), {
      ...(await candidates(repo, [goodCandidate, second])),
      config: config("limits: { max_judge_parallel: 4 }\n"),
      judgeClient: judge,
    });

    expect(added.judged?.outcomes).toEqual([{ labels }, { labels }]);
    expect(judge.contexts.length).toBe(2);
  });

  test("each finding is judged after the diff of the part it comes from", async () => {
    const { repo } = repoWithBranch();
    const second = { ...goodCandidate, title: "Second" };
    const judge = judgeLlm();
    const state = await candidates(repo, [goodCandidate, second]);

    const part = (number: number) => ({
      ...reviewerInput,
      patch: `the diff of part ${number}`,
      part: { number, count: 2 },
    });

    await runStep(await reviewComponent(JudgeStep), {
      ...state,
      review: { ...state.review, inputs: [part(1), part(2)] },
      consolidated: { ...state.consolidated, candidates: { ...state.candidates, parts: [2, 1] } },
      judgeClient: judge,
    });

    expect(judge.contexts.length).toBe(1);

    const context = judge.contexts[0] ?? "";

    expect(context.indexOf("the diff of part 1")).toBeGreaterThan(-1);
    expect(context.indexOf("title: Second")).toBeGreaterThan(context.indexOf("the diff of part 1"));
    expect(context).not.toContain("the diff of part 2");

    expect(
      judge.restarts.map((messages) => messages.map((message) => /the diff of part \d|title: .*/.exec(message)?.[0])),
    ).toEqual([["the diff of part 2", `title: ${goodCandidate.title}`]]);

    expect(judge.restarts[0]?.[0]).toContain(
      "The finding comes from part 2 of 2: the diff below holds only the files of this part.",
    );
  });

  test("in a session of its own a finding is judged with the input about the change of the part it comes from", async () => {
    const { repo } = repoWithBranch();
    const second = { ...goodCandidate, title: "Second" };
    const judge = judgeLlm();
    const state = await candidates(repo, [goodCandidate, second]);

    const part = (number: number) => ({
      ...reviewerInput,
      description: `the input of part ${number}`,
      part: { number, count: 2 },
    });

    await runStep(await reviewComponent(JudgeStep), {
      ...state,
      config: config("limits: { max_judge_parallel: 4 }\n"),
      review: { ...state.review, inputs: [part(1), part(2)] },
      consolidated: { ...state.consolidated, candidates: { ...state.candidates, parts: [2, 1] } },
      judgeClient: judge,
    });

    const of = (title: string) => judge.contexts.find((context) => FakeJudgeLlm.titleOf(context) === title);

    expect(of(goodCandidate.title)).toContain("the input of part 2");
    expect(of(goodCandidate.title)).toContain("The finding comes from part 2 of 2:");
    expect(of("Second")).toContain("the input of part 1");
  });

  test("no kept finding adds an undefined judge result and makes no judge call", async () => {
    const { repo } = repoWithBranch();
    const judge = judgeLlm();

    const added = await runStep(await reviewComponent(JudgeStep), {
      ...(await candidates(repo, [])),
      judgeClient: judge,
    });

    expect(added).toEqual({ judged: undefined });
    expect(judge.contexts.length).toBe(0);
  });
});
