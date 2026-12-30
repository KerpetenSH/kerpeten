# kerpeten

## 0.18.1

### Patch Changes

- 1c0af4a: `kerpeten --help` now says one short line for each command. `kerpeten --help --detailed` gives the rest, as a list under each command.

## 0.18.0

### Minor Changes

- d6df504: A review of a pull request or merge request now takes the settings, review rules and skills your organization set in the Kerpeten backend. The repository's `.kerpeten.yml` stands over them, except for the settings the organization locked, which Kerpeten names in a warning; a repository without a `.kerpeten.yml` can be reviewed with the organization's settings alone. With `backend_only` the file of the repository does not count. The skills of the organization stand beside those of the repository, as `org:<name>`; when both have a skill of the same name, the organization's holds. An MCP server can no longer have the name `org`.
- 78f13f8: `kerpeten collect` closes the loop with a Kerpeten backend. For each pull request or merge request of the project that was merged or closed, it sends what became of the findings: the code changed, the thread was resolved, or your team turned the finding down with a 👎 and why. The ones turned down on a merged one are not written again on the next. Run `kerpeten collect --pending` on a schedule, or `--mr <n>` for one. `kerpeten send-run --file <path>` sends the kept record of a review that could not reach the backend.
- 2f2e020: The reviewer now looks at the unwanted findings of a file before it writes a new one there. Its input names the changed files that have findings with a 👎, or findings from `--context-file`, and how many. It reads their titles and reasons with a tool, and a finding on such a file is refused until it did. A finding the team turned down is so less likely to come back in other words or on another line. A file without such findings is reviewed as before, and the judge sees only those on the file of the finding it checks.
- 228e72a: With a Kerpeten backend, a finding your team turned down with a 👎 on an earlier merge request is not written again on the next one. Before a review of a merge request Kerpeten asks the backend for the known findings of the project: the same finding is left out, and the reviewer has to read those of a changed file before it writes a new one there. A backend that is set and does not answer stops the review before any model is called, because the result would not reach it. The record of a run now also holds the findings of your `extra_reviews`.
- 127875b: The record of a run now names the skills the review had: the id, the digest of the `SKILL.md`, and whether a model read it. So you can see later which version of a skill a finding came from. A Kerpeten backend has to be updated first; an older one refuses such a record, which then stays in its file.
- d2d0a60: `kerpeten replay --run <id> --mr <n>` writes the comments of an earlier review to a pull request or merge request again, from the record the Kerpeten backend holds, and calls no model. Use it when a project moved from GitHub to GitLab or the other way, or when the comments of a review were lost. The merge request has to contain the commit the run reviewed. A finding that already has a comment there is not written twice, and one in a file that changed since goes to the summary. `--dry-run` shows the comments and writes nothing.
- 868bab5: A review that writes its comments now keeps a record of the run: every finding with its labels and score, also the ones that were not written, the models, the token usage and the time. It is a JSON file in `~/.config/kerpeten/runs/`; a dry run makes none. When you have a Kerpeten backend, the record is sent there too. Set its address and token with `KERPETEN_BACKEND_URL` and `KERPETEN_BACKEND_TOKEN`, for example as secrets of your CI, or write both into `~/.config/kerpeten/backend.json`. A backend that goes away during the review does not change how it ends: the file stays. The key `backend` in `.kerpeten.yml`, which did nothing, is gone: a file that has it is refused, so remove the key.

## 0.17.0

### Minor Changes

- 8a30349: You can add reviews of your own to the normal one. Name them under `extra_reviews` in `.kerpeten.yml`, at most three, and give each a `prompt` that says what to look for, such as performance or tenant isolation. After the normal review each one reads the same change again in a session of its own. The judge answers only valid or not valid for its findings: there is no score and no threshold, so the quality of the comments depends on your prompt. Valid findings become comments with the name of the review, within limits of their own, and the summary comment says what came of every extra review and how many findings were left out as not valid. A defect the normal review already shows is not written again, and an extra review that fails never loses the normal findings. Each one costs about as much as another normal review. Without the key nothing changes, and the setting counts after it is merged into the target branch.
- 801fbd7: Kerpeten can now send telemetry of a review to your own OpenTelemetry collector. Set `KERPETEN_TELEMETRY=otlp` and `OTEL_EXPORTER_OTLP_ENDPOINT`, and every `kerpeten review` sends one trace, with a span for each stage, reviewer part, judged finding, model call and tool call, and metrics for tokens, durations, outcomes and findings. `OTEL_LOGS_EXPORTER=otlp` sends the log lines too, with the ids of the trace. It is off by default, and nothing about it is read from `.kerpeten.yml`. No prompt, code, file path, tool input or output, finding text or error message is sent unless `KERPETEN_TELEMETRY_CAPTURE` opens it with `prompts`, `tools`, `findings` or `paths`; API keys and tokens never are. A wrong setting stops the review before it starts, and a collector that is down only leaves a warning and holds the exit up for at most 5 seconds.

## 0.16.1

### Patch Changes

- fe0c2a1: Clarify skipped-tool budget notices in `ReviewerHarness` and `JudgeHarness` so models explicitly know `write_note` remains available after `tool_call_budget` and that plain-text findings are discarded, and bump `@kerpetensh/harness-kit` to `1.3.2` for multi-step notebook drain and skipped-call logging.

## 0.16.0

### Minor Changes

- 94e9887: Kerpeten binaries are now compiled ahead of time with Bun 1.5 (`--aot`) on each target platform. The compiled executable is roughly half the previous size and starts several times faster, and no longer autoloads `.env` or `bunfig.toml` from the working directory.
- a0f07a4: Add `models.reviewer.profile` (`normal` default, `heavy` for deep multi-pass review). Make the concise single-pass reviewer (`normal-v1`, no follow-up pass, 24-call default tool budget) the standard default for higher precision and lower cost across frontier and smaller models, with `profile: heavy` preserving the full `v20` prompt and follow-up pass. Block redundant `read_file` calls in active reviewer context and preserve OpenAI-compatible Chat Completions `reasoning_content` via `@kerpetensh/harness-kit`.

### Patch Changes

- 235bdfe: Tailor the HEAD mismatch error message in GitHub Actions and GitLab CI so CI jobs see the checkout or `--base` fix instead of a local `gh`/`glab` checkout command.

## 0.15.1

### Patch Changes

- 190527b: Two different defects on the same lines, found by two parts of a large review, now both reach the judge: only findings that describe the same defect are merged, and the log holds every finding merged away. A file whose diff is cut before its last `\ No newline at end of file` marker now counts as not reviewed whole. A review whose model session could not start says so, and no longer claims that a session got a shortened list of files.

## 0.15.0

### Minor Changes

- 96b0215: Every finding now has a fingerprint: a SHA-256 of its file path, its category and the text of its lines at the head commit, with no line numbers in it. The same lines keep the same fingerprint when they move up or down in the file or only their indentation changes. `review --json` shows it as `fingerprint` on each finding; the text output is unchanged.
- 9243b55: A review of a pull request or merge request now shows the reviewer the comments already on it: Kerpeten's earlier findings, the replies to them and the comments of people, as threads. The reviewer does not report again what a comment already reports unless the code there changed, and it weighs a reply that says why something is intended against the code. The judge does not get these comments.
- 6ed8be7: With `guide: { enabled: true }` in `.kerpeten.yml`, a review of the whole change of a pull request or merge request also writes a reading guide as one comment of its own: what the change does, its flow, the order in which to read the changed files, what to check in each, and the findings of each. A review of only the later commits leaves the guide as it is, and `models.guide` can name a model of its own for it.
- 37337da: A 👎 on a line comment of Kerpeten now works. When the same finding comes back in a later run of the same pull request or merge request, Kerpeten leaves it out: it writes no line comment for it, does not list it in the summary and does not send it to the judge. `review --json` lists it with `action: "suppressed_known"` and the `comment_ref` of the earlier comment, and the text output and the summary comment count these findings. The replies under that comment are given to the reviewer as the reason. Take the 👎 back and the finding counts again in the next run. On GitLab every skin tone of 👎 counts. Line comments now carry the fingerprint of their finding in their marker; comments written by older versions are still read. When the 👎 cannot be read, the review goes on with a warning and writes no second comment for those findings.

## 0.14.0

### Minor Changes

- 312bc2b: Reviews can use the skills of MCP servers. List up to five servers under `mcp` in `.kerpeten.yml`, each with a `name`, an HTTPS `url` and, when the server needs one, `token_env`, the variable that holds its token. Kerpeten connects only to a server you trust: add `<token_env>=<url>` (or `MCP=<url>` for a server without a token) to `KERPETEN_TRUSTED_ENDPOINTS`. The skills of the servers are listed beside the repository's, as `<name>:<path>`. A server that cannot be reached is left out and the review goes on; the output says which servers connected, how many skills each gave and why one was left out.
- 3ac60c5: The reviewer and the judge can call the tools of your MCP servers. Name up to 16 tools under `tools` of a server in `.kerpeten.yml`, such as `tools: [search_docs, get_api_contract]`; only those tools reach the models, and a server without `tools` offers none. Each tool appears to the models as a tool of its own, named `<server>_<tool>` (for example `docs_search_docs`), with the server's description and input schema. Kerpeten cannot see what a tool does: a listed tool does whatever the server lets it do, and that can change things on the server's side, so list only tools you are fine with a model calling. Tools are off while the configuration of a review comes from the change instead of the base branch, and in the `--read` permission group. The output and `--json` show which tools were offered, how often each was called, and which named tools were left out and why, such as a name that one of Kerpeten's own tools already has.

## 0.13.0

### Minor Changes

- 3c27b08: Kerpeten now revisits overlooked changes in the same review session and verifies each finding without showing the judge the proposed fix. A final check can set aside preferences and incidental remarks without changing scores, and the report shows the reason and model usage.

## 0.12.0

### Minor Changes

- 111cb92: A review now writes fewer comments for the same findings, and its priorities are lower for defects that need a rare condition (judge prompt `v15`).
  
  - **Labels.** `data_loss` now means the loss of data that was already stored; a file that is changed or refused while it comes in is `broken` or `degraded`. The new `trigger: extreme` is for a defect that needs several rare conditions at once, and the new `origin: worsened` for a defect that was there before and that the change made worse.
  - **Priority.** A finding is `P0` only with `trigger: normal`. A `security_vuln`, `data_loss` or `broken_core` finding is `P1` with an unusual or unknown trigger and `P2` with an extreme one; a `broken` finding with an extreme trigger is `P3`.
  - **Score.** New keys under `scoring` in `.kerpeten.yml`: `trigger_penalty.extreme` (default 50) and `origin_penalty` (`worsened` 10, `pre_existing` 20). A `worsened` finding is written in the summary, never inline, as a `pre_existing` one is.
  - **Summary limit.** The new `limits.max_summary_comments` (default 10) caps the findings in the summary. The ones with the highest score stay, the rest are stored, and the summary says how many were left out.
  - **Duplicates.** Before the judge runs, one model call merges findings that name the same cause and the same fix. It runs only when a review has more than one finding, and when it fails the findings go to the judge unmerged.
- 8847582: The judge now gets everything the reviewer got about the change (judge prompt `v12`). With each finding it gets the title and the description of the merge request, the changed and the skipped files, the diff, the known findings, the rule files or `REVIEW.md` as on the target branch, the list of skills and the extra context. Until now it got only the finding and the diff of the finding's file. In a review in parts the judge gets the input of the part the finding comes from, and in a later run of a merge request it gets the diff of the new commits, as the reviewer does. A judge call sends more input tokens than before.
- 8ae04d4: The judge now has one job: to put its labels on a finding (judge prompt `v12`). The first label, `verdict`, says whether the defect is real: verified (the code shows the failure), refuted (the code rules it out) or unverified (the code decides neither). The other labels say what kind of defect it is. The judge no longer tries to refute a finding first, no longer leans toward `unverified` on a tie, and no longer stops after one lookup: it searches the repository as much as the finding needs. Every finding gets the same check.
- 5747b16: Test files are no longer reviewed in parts of their own. A review now fills its parts with code and test files together, in folder order, so a test is read beside the code of its folder and a change of code and tests that fits the budget is one part. A part has no `kind` any more: the text output prints `part 1/2, 3 files`, and the `parts` of `--json` have no `kind` field. The `tests` key of `.kerpeten.yml` is no longer read, and a file that still sets it stops the review with an error that says so: remove the key.
- 7d73ca1: A long review session is now compacted before its context window is full, and one judge session labels all the findings of a change (reviewer and judge prompt `v14`). Until now a session that outgrew the window of its model failed, and every finding had a judge session of its own that was sent the description of the change again.
  
  - **The reviewer** still reviews each part of a large change in a session of its own, four at a time (`max_reviewer_parallel`, default 4). With `max_reviewer_parallel: 1` one session reviews the whole change: it gets the change once and then the diff of each part in a message of its own, and the next part comes when it ends the part before it. If that session ends on a failed model step, one new session goes on from the part that was open, once in a review and within the time that is left.
  - **The judge** now works in one session by default (`max_judge_parallel`, default 1). Every finding starts from the start of that session: the work on the finding before it is dropped, so the model sees the change, the diff of the finding's part and the finding, exactly as a session of its own would, and reads the first two from the prompt cache. A higher number gives every finding a session of its own again, with at most that many at a time. Set it to 4 for the earlier behaviour.
  - **Compaction.** Before a request that would not leave 15% of the context window free, the model writes a summary of its work under fixed headings, and the session goes on with the change, the diff of the part it is on, and a checkpoint. The diff is never part of what is compacted, so it stays in the prompt cache. The reviewer's checkpoint holds the findings so far and the files and lines read, which Kerpeten writes itself, and what the model wrote: what it reviewed, what it ruled out, its open leads, and facts about the code. The last steps of the session follow as plain text. A request the provider refuses as too long is answered the same way. The log line `session compacted` says when it happens, and `reviewer ended` and `judge stage ended` count it in `compactions`.
  - **The size of the context window** comes from the new `context_window` of a model in `.kerpeten.yml` (in tokens, 16000 at least), or else from the provider: Anthropic and OpenRouter say it for a model. For another provider without `context_window`, Kerpeten takes 200000 tokens and the log line `context window` says so: set `context_window` for a model whose window differs.
  - **The size of a part** now follows the context windows of both models, the smaller of the two: the instructions, the description of the change and the diff of one part take at most 45% of it together. With a window of 200000 tokens that leaves about 250000 characters for the diff, where a file's diff was cut at 400000; a part of a review in several sessions holds 100000 characters at most, as before. The log line `diff part size` gives the numbers of a run.
  - **The same start for every session.** All reviewer sessions of a review, and all judge sessions, mark their data blocks with the same nonce, so they start with the same text and a later session reads it from the prompt cache.
  - `max_tool_calls` and `max_judge_tool_calls` hold for each part and each finding, as before.
  - With one reviewer session the notice `each reviewer session got ... changed files listed` is not printed: the session gets the diff of every part.
- be954f4: The reviewer now has one job: to find defects and write down every one it suspects (reviewer prompt `v12`). Until now it checked each candidate itself and left out what it could not confirm, so it did the work of the judge and a defect it was not sure of was never seen. It no longer confirms a finding, no longer takes one back because it came to doubt it, and follows a trail in the code as far as it can show a new defect. A finding says nothing about how sure the reviewer is. A review can give more findings than before, and more of them can be ones that the judge refutes. The reviewer prompt no longer speaks of the judge, and the judge prompt no longer speaks of the reviewer: each is told only its own job.

### Patch Changes

- 111cb92: A ChatGPT response stream that fails with a passing error, such as `server_is_overloaded`, is now tried again. Until now such an error ended the session, and a judge session that ended this way left the findings after it without labels.

## 0.11.0

### Minor Changes

- ccff0f8: The reviewer and the judge now use the skills of the repository. When the project has skills, both models get their list, one line a skill with its id and its description, and the reviewer reads the `SKILL.md` of the skills that cover the changed code. A rule that a skill writes down for the code counts like a rule of `AGENTS.md`: changed code that breaks it is a `convention` finding whose evidence cites the line of the skill, such as `repo:error-handling/SKILL.md:12`, and the judge reads that line with `read_skill` before the finding stands. A skill is data: it cannot change the task of a review, and what it says about running commands or about how to work is ignored. The reviewer and judge prompts are `v8`. A repository without skills gets no list.

## 0.10.0

### Minor Changes

- 80d575c: Kerpeten reads Agent Skills from the repository. A folder with a `SKILL.md` under `.kerpeten/skills`, or under the folders that `skills.paths` in `.kerpeten.yml` names, is a skill, read as the branch the change goes into has it. The reviewer and the judge get a `read_skill` tool, and the output of a review says which skills there were, which were read, why one was left out and which source could not list its skills. The prompts do not speak of skills yet.
  
  A review reads its `.kerpeten.yml` from the commit of the branch the change goes into, not from the change, so a change cannot weaken its own review. When that commit has no usable file, the review takes the file of the change and says why. A change that edits the file is told so in the log, in the new `config` key of the JSON output and in the summary comment.
  
  On GitLab the base commit of a merge request is now the commit of its target branch, the one GitLab names as `diff_refs.start_sha`, and no longer the merge base. That commit is the last one of the target branch at the time the merge request's branch was last pushed. `REVIEW.md`, the skills and `.kerpeten.yml` are read from it, so a merge request that left its target branch long ago is no longer reviewed with the files of the commit it left, and `merge_request.base_sha` of the JSON output names that commit. A git that cannot read the base commit stops the review instead of giving way to the file of the change.

## 0.9.0

### Minor Changes

- 8c8bf25: A project can say how it wants to be reviewed in a `REVIEW.md` in the repository root: what to look at, what to leave out, what to report always. The reviewer gets it on every run. The file is read from the branch the change goes into, never from the change itself, so a pull request cannot set the instructions of its own review; a change that holds another `REVIEW.md` gets a warning. When `REVIEW.md` is there, `AGENTS.md` and `CLAUDE.md` are not read. A rule of `REVIEW.md` that the changed code breaks is a `convention` finding. A `REVIEW.md` that cannot be read, or that is longer than 40,000 characters, stops the review: it is never cut. The reviewer and judge prompts are `v7`.
- 29e6484: The reviewer now reviews changed test code too. A test with an assertion that cannot fail, or a test that never checks what its name says, is reported as a `bug`. A test that could be stricter or cover more cases is still left out, like every missing test. The reviewer prompt is `v6`.

## 0.8.0

### Minor Changes

- ce37f9a: New prompt versions: reviewer v5 and judge v6. The model writes its answer into a notebook while it works, instead of in a separate final request.
  
  - Both roles get a notebook with three tools: `write_note` writes a note under a short key and replaces the note that key already holds, `list_notes` shows the keys, and `remove_note` takes a note out.
  - For the reviewer each note is one confirmed finding, and the review's findings are the notes in the notebook. The model no longer has to keep its findings in mind until the end and write them out again.
  - The judge's notebook takes one note, its labels. Writing it ends the judge's run: accepted labels are final, and no closing reply is asked for, which saves one model call per finding. A judge that ends with an empty notebook gives a judge error.
  - No request sends an answer format and there is no final call, so every provider keeps the whole conversation in its prompt cache, and the model can write plain text beside its tool calls. In a measured review on Claude Sonnet 5.5 the cost fell by about a third against 0.7.1 (the final call was 43-45% of its cost), with 79% of the input read from the cache instead of 56%. That was measured with tools named `save_finding` and `submit_verdict`; the notebook does the same work under the names above.
  - Calls of the notebook tools do not count toward `tool_call_budget`. When the budget runs out, the model gets one more step in which only they run, so it can still write what it confirmed.
  - A reviewer whose model step fails before it wrote a finding gives no result, not an empty review; the error is the failed step's error.
  - A reply that is cut off at `max_output_tokens` before the model called a tool or finished it counts as a failed step: the review keeps the findings written so far and says that it was cut short, and with none written it gives no result. Seen with GLM-5.4 at 16,000 output tokens, where both parts of a review ended this way and looked like a clean review with no findings. Raise `max_output_tokens` when this error shows.
  - The last line of the reviewer's and the judge's input no longer says that a structured result is asked for afterwards.
  - The language section of both prompts no longer suggests that the comment language differs from English. With the tag `en`, Claude Sonnet 5.5 wrote the judge's rationale in German, French or Portuguese in three of seven findings.
  - The reviewer's closing reply is the single word `Done`. Nobody reads it, since the findings are in the notebook, and on Claude Sonnet 5.5 the closing replies were 20% of the reviewer's output tokens.
  - The earlier prompt files (reviewer v1 to v4, judge v1 to v5) are removed, and with them the final call: each role has one prompt.

## 0.7.1

### Patch Changes

- 523fae9: When a judge's model call fails before it has checked a finding, the finding is now left unjudged with the error `model_error: the judge's model step failed: …` instead of getting a verdict the judge never investigated. Kerpeten also moves to harness-kit 0.4.0, which keeps the prompt cache through to the final answer on the ChatGPT plan and the OpenAI Responses API and often saves the separate final call.
- 7329681: Move to harness-kit 0.5.0. Reviews with the `openai` provider on OpenAI's own endpoint and with the `openrouter` provider now keep more of the prompt in the provider's cache: GPT-5.6 and later models share the cached system prompt across parallel sessions, earlier OpenAI models carry a per-session cache key, and OpenRouter keeps a session on one upstream provider and no longer sends more cache marks than Anthropic models accept.

## 0.7.0

### Minor Changes

- 1296d91: A diff longer than the group budget is reviewed in parts: each group of files gets a reviewer session of its own, with every changed file listed and only the diff of its group, at most `limits.max_reviewer_parallel` sessions at a time (4 when left out). `max_duration_minutes` holds for all sessions together and `max_tool_calls` for each. Test files are reviewed in parts of their own by the same reviewer. Findings that repeat one of an earlier part (same file, overlapping lines, same category) are dropped before the judge and logged. The output lists the parts, and the changed files a part did not review, with the reason: a session that failed, ran out of time or did not start, or a file whose diff is longer than the input limit and whose rest the reviewer did not read with `read_file`; such a review is partial. In `--json`, `parts` and `not_reviewed_files` replace `diff_cut_at`, which moves into the part whose diff was cut.
- 67f9fc1: `.kerpeten.yml` takes a `tests` list of globs that names more test files beside the built-in ones, such as `e2e/**`. Kerpeten keeps test files apart from code when it splits a diff into groups.

## 0.6.0

### Minor Changes

- 8221dca: A model's `base_url` may now be a plain `http` address on this machine (`localhost`, `127.0.0.1` or `[::1]`), so Kerpeten can review with a local model server such as Ollama or LM Studio. Any other address must still be `https`.

## 0.5.0

### Minor Changes

- 20a9624: `kerpeten review` without `--mr` takes the pull request or merge request number from CI: in a GitHub Actions job for a `pull_request` or `pull_request_target` event, and in a GitLab merge request pipeline (`CI_MERGE_REQUEST_IID`). An explicit `--mr` still wins.

## 0.4.0

### Minor Changes

- b751aa5: `kerpeten review --mr <n>` now writes its comments to a GitLab merge request too, from the account `glab` is signed in with: the comments on lines as threads that are published together, and one summary comment that later runs update. A review of a merge request is incremental like one of a pull request: a later run covers only the commits after the last reviewed one. A draft comment of your own that is not published yet on the merge request stops a writing run before it starts, because publishing the review's comments would publish it too. Text of a model that GitLab would take for a reference (`!12`, `&12`, `~label`, `%milestone`, `$12`, `GL-12`, `[issue:12]`) or for a quick action (a line that starts with `/` and a word) is now shown as code, on GitHub too.
- 553bc32: `kerpeten review --mr <n>` is incremental. The first run reviews the whole pull request, and a later run reviews only the commits after the last reviewed one, which it reads from the summary comment your own account wrote; in a GitHub Actions job that is the account of the workflow's token. `--full` reviews the whole pull request again; a run that cannot use the last reviewed commit does so too, and says why. The output has a `scope:` line, and `--json` has `review_scope`, `reviewed_from_sha` and `full_fallback_reason`.
  
  A run whose diff is longer than the reviewer's input limit is not whole: its summary comment says that the diff was too long to be read whole, so findings may be missing, and the last reviewed commit does not move, so the next run reviews the same commits again. The text output has a `review: DIFF CUT` line, and `--json` has `diff_cut_at` with the limit in characters.
- 852af9d: The judge now marks facts and Kerpeten derives the rest. For each finding the judge says what goes wrong (`impact`), under which conditions (`trigger`), how big the fix is (`fix_effort`), what the code shows (`verdict`) and whether the change brought the defect (`origin`); it no longer gives a priority, and `nature` is gone. The score, the priority (`P0` to `P3`) and the action come from those facts by fixed rules, so the same facts always give the same result. An unverified finding never gets a line comment: one whose impact is `broken` or heavier and that names an open question goes to the summary comment, which shows the question, and every other one is only stored. A defect that was there before the change (`origin: pre_existing`) or whose origin is unknown goes to the summary at most. The output shows the facts first and then what was derived, and `--json` has `impact`, `trigger`, `origin` and, when the judge gave them, `trigger_condition`, `open_question` and `origin_evidence`.
  
  The `verdict` in the output is the one that counted, which the score and the action came from. A finding the judge called verified with an unknown trigger counts as unverified: the text shows `verdict unverified (the judge said verified, but the trigger is unknown)`, and `--json` has `verdict: "unverified"` with the judge's own value in `judge_verdict`, which is there only when the two differ.
  
  Upgrade note: `scoring` in `.kerpeten.yml` has new keys: `impact` (points for each impact), `trigger_penalty` (`unusual`, `unknown`), `hard_fix_penalty`, `convention` and `unverified_multiplier`. A file that still sets `scoring.priority`, `scoring.nature`, `scoring.fix_effort` or `scoring.verdict` stops the review with an error that names the new keys; remove them or set the new ones. The default of `thresholds.summary` moves from 20 to 30. A script that reads `--json` finds `priority` with the new value `P3`, `fix_effort` with the new value `n/a`, and no `nature`.
- ad5ed47: A review now skips mechanical files under any `.kerpeten.yml`: lockfiles, minified files and their source maps, snapshot files, generated files and files git calls binary. Their diff is not sent to the models; the output lists them under `skipped files` (`skipped_files` in `--json`) with the rule that skipped each, and the reviewer is told their names. `ignore` now adds to these built-in rules, and the new `include` list brings a file back: a file that matches `include` is always reviewed. Upgrade note: more files are skipped than before, for everyone, and `ignore: []` no longer means "review everything"; write `include: ["**"]` for that.

### Patch Changes

- 460cde1: The fixed texts of a comment are now English for every comment language. `comment_language` still decides the language the models write the findings in.
  
  Review comments are easier to read. A line comment starts with the priority and the category, each with its badge (🔴 P0, 🟠 P1, 🟡 P2, ⚪ P3; 🐛 Bug, 🔒 Security and so on), then the title, the problem and, after a rule, the fix under its own heading; the thumbs-down note is small and comes last. In the summary comment each finding has its priority in its heading, its place and category on the next line, and a rule between it and the next one.

## 0.3.0

### Minor Changes

- 3f7a352: `kerpeten review --mr <n>` without `--dry-run` now writes its comments to the GitHub pull request, from the account `gh` is signed in with: a comment on the lines of each finding that earns one and one summary comment, which a later run updates. The output shows a `comment_ref` for every written finding, and the command ends with 1 when a comment could not be written.

## 0.2.1

### Patch Changes

- 9969db2: A review no longer waits past its time limit for a tool call that does not end: the call is left behind and the review ends as partial. A git command that does not finish within two minutes is stopped and reported as an error.

## 0.2.0

### Minor Changes

- 9c5e210: `kerpeten review --dry-run --mr <n>` now shows a comment plan: which findings would become comments on lines of the diff, which would go to the one summary comment and which are already written on the pull request, with the exact text of every comment in `--json`. Nothing is posted yet.
- 63e3da8: Review comments are in English when `.kerpeten.yml` does not set `comment_language`. They were in Turkish before; add `comment_language: tr` to keep that.
- 63e3da8: `kerpeten init` asks for the provider and the model of the reviewer and of the judge and for the language of the review comments, writes `.kerpeten.yml` to the root of the repository and tells what is still missing: ripgrep, a key or a ChatGPT sign-in. It never changes a `.kerpeten.yml` that is already there.
- 02be16a: `kerpeten review --dry-run --mr <n>` also reviews a GitLab merge request, read through the GitLab CLI (`glab`). The pull request or merge request is read from the project of the `origin` remote. The platform comes from the host of that remote (`github.com` or `gitlab.com`); for any other host, set the new `platform: github | gitlab` key in `.kerpeten.yml`.
- f97fed3: `kerpeten review --dry-run --mr <n>` reviews GitHub pull request `n` of the repository the `origin` remote names: it reads the pull request with the GitHub CLI (`gh`) and gives the reviewer its title and description. The working copy must be at the last commit of the pull request, and nothing is posted to it yet.
