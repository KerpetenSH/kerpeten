---
"kerpeten": minor
---

`kerpeten review --mr <n>` is incremental. The first run reviews the whole pull request, and a later run reviews only the commits after the last reviewed one, which it reads from the summary comment your own account wrote; in a GitHub Actions job that is the account of the workflow's token. `--full` reviews the whole pull request again; a run that cannot use the last reviewed commit does so too, and says why. The output has a `scope:` line, and `--json` has `review_scope`, `reviewed_from_sha` and `full_fallback_reason`.
