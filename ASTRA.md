# Astra review experiments

Run the usual review command from this checkout with the variables below. Unset both for the control. Use the same commit, PR, explicit model effort, part size, deadlines and scoring dataset for every arm.

| Variable | Effect |
| --- | --- |
| `KERPETEN_ASTRA_REVIEW=context` | Ask for a consumer check when a grep hit outside the changed files has not been read, or no external file has been read at all. |
| `KERPETEN_ASTRA_REVIEW=hunks` | Revisit up to twelve finding locations for independent defects, without repository calls. Skip an empty notebook. |
| `KERPETEN_ASTRA_REVIEW=both` | Combine eligible checks into one extra assignment per successful session. |
| `KERPETEN_ASTRA_REVIEW=f` | Run two independent `hunks` reviews, then consolidate and judge the pooled candidates once. |
| `KERPETEN_ASTRA_REVIEW=g` | Use reviewer v15 once with `both` follow-up and compact judge v18 by default. |
| `KERPETEN_ASTRA_REVIEW=h` | Use reviewer v16 (v14 discovery with examples) once with `both` and compact judge v18 by default. |
| `KERPETEN_ASTRA_REVIEW=coverage` | Use the standard reviewer and judge with a final pass over hunks without a note. |
| `KERPETEN_ASTRA_REVIEW=i` | Run v17 with the coverage pass and compact judge v18. |
| `KERPETEN_ASTRA_REVIEW=j` | Group files at 40k characters for parallel review, v18 discovery with coverage and compact judge v19. |
| `KERPETEN_ASTRA_REVIEW=k` | Use reviewer v17, first revisit uncovered ranges and then check independent counterexamples. Compact judge v19. |
| `KERPETEN_ASTRA_REVIEW=l` | Run K, then use the configured judge model for an independent v18 review, consolidate once and judge with v19. |
| `KERPETEN_ASTRA_REVIEW=m` | Run I discovery, then ask the same model in a new session for additional defects using the diff and prior titles. Compact judge v19. |
| `KERPETEN_ASTRA_REVIEW=n` | Run K, then audit the proposed comments together in a separate session on the reviewer model. |
| `KERPETEN_ASTRA_REVIEW=o` | Run the same audit as N, deferring only preferences and incidental remarks. |
| `KERPETEN_ASTRA_JUDGE=v19` | Check the decisive missing fact with one batch of reads when possible. |
| `KERPETEN_ASTRA_JUDGE=1` | Omit the proposed fix, ask for narrow expandable reads, and put evidence and rationale before the verdict in the tool schema. Validation and publishing rules still apply. |
| `KERPETEN_ASTRA_JUDGE=v16` | Compact judge: check reachability, execution and failure in order. |
| `KERPETEN_ASTRA_JUDGE=v17` | Compact judge: compare expected and actual behavior for the same input, separating compound claims. |
| `KERPETEN_ASTRA_JUDGE=v18` | Compact judge: test a concrete failing example against the strongest guard or fallback. |

Run the reviewer arms separately first, then compare the winning arm with and without the compact judge. For example, prefix the existing command with `KERPETEN_ASTRA_REVIEW=both KERPETEN_ASTRA_JUDGE=1`.

The extra assignment reuses the live session with a separate notebook. It shares the deadline and can spend at most three remaining repository calls from the last part. One search and two reads are requested, not individually enforced. External hits are hints, not proof of a dependency. Up to six unread locations are shown. A model can still decline to investigate.

Use `astra finding` (round, file, line and SHA-256 of the parsed finding) to compare candidates before consolidation. `astra ended` reports incremental model usage, exact repeats of first-pass findings, and any early stop of the optional pass. These tokens are already included in reviewer totals. A failed optional model step does not invalidate a completed first pass. `astra skipped` marks a session without eligible work.

Compare unique matches gained **and lost**, precision, F2, comments per PR and total cost per match. A new notebook entry is not necessarily a published or correct finding.

## ChatGPT comparison on 13 December 2026

Use this configuration in `.kerpeten.yml` on the base commit for K and L, and for I with judge v19.

```yaml
models:
  reviewer: { provider: chatgpt, model: gpt-6.2-sol }
  judge: { provider: chatgpt, model: gpt-6-luna, effort: max }
limits:
  max_judge_parallel: 3
```

Run from the repository being reviewed. Set `ASTRA` to this checkout, `BASE` to the base commit and `CONTEXT` to a text file containing the PR title and description. Use a separate dry run for each configuration.

```sh
unset KERPETEN_ASTRA_JUDGE KERPETEN_ASTRA_REPLAY
KERPETEN_ASTRA_REVIEW=k bun "$ASTRA/scripts/kerpeten.ts" review --dry-run --base "$BASE" --extra-context "$CONTEXT" --json
```

For L change `k` to `l`. For the lower-cost single-reviewer run set both `KERPETEN_ASTRA_REVIEW=i` and `KERPETEN_ASTRA_JUDGE=v19`. Leave the judge tool limit at its default for these three configurations.

The same five PRs had 89 gold-v7 references. Each published comment could match one reference at most, and each reference counted once per run. Tool-free Sol 6.2 at medium effort matched the comments without seeing the run name. Precision and F2 pool comments across repeats. Cost uses logged usage for both review and verification, with the Sol 6.1 rates as a proxy for Sol 6.2. It excludes the external matcher.

| Run | Matches | Comments | Precision | Recall | F2 | Estimated USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Master 2590e6d ×3 | 57.67 | 159.67 | 36.12% | 64.79% | 55.91 | 3.521 |
| K dc1965b ×3 | 63.33 | 143.00 | 44.29% | 71.16% | 63.46 | 3.076 |
| I with judge v19 | 58.00 | 113.00 | 51.33% | 65.17% | 61.83 | 2.365 |
| L | 63.00 | 176.00 | 35.80% | 70.79% | 59.21 | 3.524 |
| Open Code Review 1.14.11 with Sol | 55.00 | 182.00 | 30.22% | 61.80% | 51.12 | 8.354 |
| Open Code Review 1.14.11 with Luna max | 34.00 | 77.00 | 44.16% | 38.20% | 39.26 | 0.604 |

Master matched 57, 59 and 57 references. Four judge timeouts left 28 candidates undecided. Only these candidates went back to the same judge, preserving existing decisions. Master averaged 57.33 matches before completion. Four interrupted calls lack token counts, so estimated master cost is a lower bound.

K matched 62, 64 and 64 references with no missing judge decisions. It stayed within the precision and cost limits. The requested 40% increase would take 81 matches in one run. No configuration reached that target. The remaining rows each cover one run. Open Code Review used its ChatGPT provider with a single model for both stages. Selection and scoring used the same five PRs, so a separate evaluation is needed to establish performance on unseen changes.

## M · Fresh review with earlier titles

Use `KERPETEN_ASTRA_REVIEW=m`. The primary reviewer uses v17 and the coverage pass. In the second session, v19 asks the same model to work from the diff and skip issues already named. It gets only the first review’s file paths and titles alongside the existing known findings. These items use the normal fenced data format and the same length limits. No earlier findings are added to the judge’s known list. Repository reads are discouraged by the second prompt. Tool availability and permission checks stay unchanged. Include both reviewer usage entries in cost.

## L · Complementary reviewers

Use `KERPETEN_ASTRA_REVIEW=l` with Sol 6.2 as reviewer and Luna max as judge. The first reviewer works as in K. A second independent reviewer uses the judge model in a fresh session with v18 and a hunk pass, without seeing earlier notes. Both use the same file groups and reviewer deadline. The larger prompt and the smaller model context determine available space. Exact repeats are removed before consolidation. The judge evaluates the combined candidates in new sessions.

The usage report has two reviewer entries followed by the judge entry when there are findings to verify. Sum both reviewer entries by model. The judge entry includes consolidation.

## K · Contrast behavior after a proposed repair

Use `KERPETEN_ASTRA_REVIEW=k` with normal file grouping. The first follow-up assignment uses the I coverage check. In a second assignment the same reviewer assumes the earlier issues are repaired and traces remaining behavior backward from consumers. Both assignments use the original history, share an extra notebook and have no additional repository calls. Tokens and steps from both count toward the reviewer totals. The experiment uses the J judge settings.

## J · Focus on smaller groups

Set `KERPETEN_ASTRA_REVIEW=j`. The parallel reviewer packs whole files into 40,000-character groups, still respecting the model window. A single large file can exceed the group target. The single-session mode keeps its existing grouping. Each session looks for independent failures before investigating external callers. Its final pass covers ranges with no note. The compact judge uses the supplied diff first and asks for a batch of narrow reads when necessary. For the experiment, use three parallel judge sessions and leave the judge tool limit unset. A configured hard limit still applies.

## I · Revisit hunks without findings

Set `KERPETEN_ASTRA_REVIEW=i` and leave the judge override and replay unset. Reviewer v17 compares normal outcomes to a contrasting case and looks outside the diff for changes in behavior at a handoff. Twelve repository calls per part is a prompt guideline. Existing configuration limits still apply.

The final assignment reuses the session and permits no additional repository calls. It considers up to twelve diff ranges, taking one per file before returning for more and prioritizing files without a finding. This includes deletion locations and can run after an empty notebook. When every range already overlaps a note, the existing hunk check looks for independent repairs. Neither pass changes the publication thresholds.

For the ChatGPT experiment, use Sol 6.2 at its default effort or Luna at max as the reviewer. Both use Luna max as the judge with `limits.max_judge_parallel: 3` and `limits.max_judge_tool_calls: 3`. These limits differ from the control. Compare the two runs as configurations, without attributing an effect to the prompt alone.

## H: discovery before verification

Use the G command below with `KERPETEN_ASTRA_REVIEW=h`. Hold models, effort, diff limits and judge fixed. Compare with `both` plus `v18` and G. Compare unique matches before and after judging, precision, recall, F2 and total cost. The first successful reviewer `write_note` step is a diagnostic, not a quality metric.

H keeps v14's discovery role. It replaces the prose suspicion list with direct notebook calls, illustrates independent repairs, fallback contracts, stale state and false-passing tests, and defines when a text-only turn is appropriate. The examples are synthetic. No automatic retries or extra sessions were added.

Design references: [Opus 5.5 unattended runs](https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5-5#unattended-agentic-runs), [Anthropic on examples](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents), [OpenAI on completeness](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-5.4#prompting-best-practices).

## G: combined reviewer

Set `KERPETEN_ASTRA_REVIEW=g` with `KERPETEN_ASTRA_JUDGE` and `KERPETEN_ASTRA_REPLAY` unset. An explicit judge selection overrides the default. Use the same base configuration as E (Opus 5.5 medium and Haiku 5.5 medium). From the benchmark checkout:

```sh
env -u KERPETEN_ASTRA_JUDGE -u KERPETEN_ASTRA_REPLAY KERPETEN_ASTRA_REVIEW=g bun "$ASTRA/scripts/kerpeten.ts" review --dry-run --base "$BASE" --json
```

Reviewer v15 separates independently fixable issues, traces consumers and later reads, checks state transitions and boundaries, and mentally changes behavior to detect tests that falsely pass. These checks share the initial review. The optional final assignment uses E's existing context and hunk checks. Compare against `KERPETEN_ASTRA_REVIEW=both KERPETEN_ASTRA_JUDGE=v18` to hold the judge constant.

## Judge comparison on E

`1` is the compact v15 control. Select exactly one value above. For a fresh E review combine it with `KERPETEN_ASTRA_REVIEW=both`. Check `astra compact judge` for the prompt version. Fresh reviews regenerate candidates and cannot isolate a prompt change.

For a paired comparison, replay the same 89 post-consolidation candidates with their original diff parts, order, checkout, Haiku effort and limits. Set `KERPETEN_ASTRA_REPLAY` to a JSON file `{"findings": [...], "parts": [...]}`: the reviewer findings as they went to the judge and, in the same order, the number of the diff part each came from. The review then runs no reviewer session, no candidate check and no consolidation; the judge gets exactly these candidates. Combine it with one `KERPETEN_ASTRA_JUDGE` value and leave `KERPETEN_ASTRA_REVIEW` unset. Supply only original finding fields, never previous decisions or reference matches. Keep the scorer and thresholds fixed. Compare gained and lost matches, precision, recall, F2, cost, refused calls and verified findings below threshold.

The short prompts simplify the decision, not the wire format: verdict answers whether the failure exists, impact describes its direct effect, trigger counts exceptional prerequisites, origin compares before and after, and effort describes repair scope. Missing traffic counts do not imply a rare trigger. `verified` with `trigger: unknown` counts as unverified. The original finding text is retained, so inspect any partially supported comments for misleading wording.

## F: two C reviews with Haiku 5.5 max

Put the model settings in the **base commit** of the benchmark repository. The review command prefers the configuration from the base over changes in the reviewed branch.

```yaml
models:
  reviewer: { provider: anthropic, model: claude-opus-5-5, effort: medium }
  judge: { provider: anthropic, model: claude-haiku-5-5, effort: max }
```

From the benchmark checkout, with `ANTHROPIC_API_KEY` set and `ASTRA` pointing at this worktree:

```sh
unset KERPETEN_ASTRA_JUDGE
KERPETEN_ASTRA_REVIEW=f bun "$ASTRA/scripts/kerpeten.ts" review --dry-run --base "$BASE" --json
```

F uses the configured models. Confirm `judge_effort=max` in `review started`. The two reviews run in sequence under the original reviewer deadline and parallelism limit. Each has its own sessions, notebook and reads. Only the input prefix is shared for caching. The second review does not see the first review's candidates. A failed replica leaves the other review's findings available and marks the result partial.

`reviewer=1` and `reviewer=2` identify each review in the logs. `astra pair ended` counts candidates before filtering and semantic consolidation, after removing exact cross-review repeats within a part. Usage includes both reviews. The judge stage uses the usual `max_judge_parallel` (default 1); each surviving candidate gets one verdict. To isolate the effect of doubling the reviewer, run `hunks` with the same Haiku effort as the control.

## N and O · Check comments before publication

Run `KERPETEN_ASTRA_REVIEW=n bun scripts/kerpeten.ts review --dry-run --base main --json` from this checkout. For a paired control use `k` with the same models and inputs. The experiment used Sol 6.2 as reviewer and Luna Max for the per-finding judge.

N starts one tool-free session on the reviewer model after scoring. It sees the change description and the proposed inline and summary comments with their evidence and rationale. A local review uses the supplied extra context when present. The session has no repository access. Source-based origin and duplication decisions stay with the earlier stages.

A deferred comment keeps its score, facts and text. The JSON result marks its action as `stored` and records `audit_reason` as `unsupported`, `incidental` or `preference`. The usage report includes a separate judge entry with the model actually called. The audit has its own timeout of up to six minutes, capped by the configured judge duration. It skips incomplete reviews and inputs over 120,000 serialized characters. A failed call or invalid report IDs leave the original actions intact and emit a warning.


Use `KERPETEN_ASTRA_REVIEW=o` for the narrower policy. O preserves the source-aware judge’s decision if the last session questions the evidence. It defers only `preference` and `incidental` comments. Both settings use identical inputs, instructions and call budgets. O was devised after reviewing the broader validation results and still needs independent evaluation on new changes.

## O with a 25-point summary threshold

[The G6 experiment configuration](examples/astra-o-summary-25.yml) uses the same models, judge parallelism and prompts as the O control. The only scoring change is `thresholds.summary`, from 30 to 25. The inline threshold stays at 60. To try the scoring change in an existing project, set the summary threshold in the base branch’s `.kerpeten.yml` and keep the other project settings.

```yaml
thresholds:
  summary: 25
```

Use `KERPETEN_ASTRA_REVIEW=o` for the audit. An introduced, verified degradation with an unusual trigger and an easy fix gets 45 − 20 = 25 points. The lower threshold sends it to the final audit for possible inclusion in the summary. The same finding with a hard fix scores 15 and stays stored. The verification labels, the inline threshold and the rules for unverified and refuted findings are unchanged.

For a paired comparison, use the same candidate list for both settings. Recompute the scores before running the final audit, since its input can change. Measure unique matches, missed issues and total comments alongside F2. Local dry runs count eligible comments before platform limits and do not publish them.

The 25-point example is experimental. Five development rounds on five changes raised mean F2 from 64.26 to 66.26. On 20 disjoint changes with 41 references, it kept the same 18 matches and raised mean comment count from 194.2 to 214.4. Mean F2 fell from 25.13 to 23.79. Keep the default threshold of 30 for O. Each new change used one source review and five independent publication audits per threshold. The two sets use different reference lists.
