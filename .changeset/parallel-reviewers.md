---
"kerpeten": minor
---

A diff longer than the group budget is reviewed in parts: each group of files gets a reviewer session of its own, with every changed file listed and only the diff of its group, at most `limits.max_reviewer_parallel` sessions at a time (4 when left out). `max_duration_minutes` holds for all sessions together and `max_tool_calls` for each. Test files are reviewed in parts of their own by the same reviewer. Findings that repeat one of an earlier part (same file, overlapping lines, same category) are dropped before the judge and logged. The output lists the parts, and the changed files a part did not review, with the reason: a session that failed, ran out of time or did not start, or a file whose diff is longer than the input limit and whose rest the reviewer did not read with `read_file`; such a review is partial. In `--json`, `parts` and `not_reviewed_files` replace `diff_cut_at`, which moves into the part whose diff was cut.
