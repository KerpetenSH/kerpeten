---
"kerpeten": minor
---

`kerpeten review --mr <n>` is incremental. The first run reviews the whole pull request, and a later run reviews only the commits after the last reviewed one, which it reads from the summary comment your own account wrote; in a GitHub Actions job that is the account of the workflow's token. `--full` reviews the whole pull request again; a run that cannot use the last reviewed commit does so too, and says why. The output has a `scope:` line, and `--json` has `review_scope`, `reviewed_from_sha` and `full_fallback_reason`.

A run whose diff is longer than the reviewer's input limit is not whole: its summary comment says that the diff was too long to be read whole, so findings may be missing, and the last reviewed commit does not move, so the next run reviews the same commits again. The text output has a `review: DIFF CUT` line, and `--json` has `diff_cut_at` with the limit in characters.
