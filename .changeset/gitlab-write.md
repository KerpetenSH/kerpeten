---
"kerpeten": minor
---

`kerpeten review --mr <n>` now writes its comments to a GitLab merge request too, from the account `glab` is signed in with: the comments on lines as threads that are published together, and one summary comment that later runs update. A review of a merge request is incremental like one of a pull request: a later run covers only the commits after the last reviewed one. A draft comment of your own that is not published yet on the merge request stops a writing run before it starts, because publishing the review's comments would publish it too. Text of a model that GitLab would take for a reference (`!12`, `&12`, `~label`, `%milestone`, `$12`, `GL-12`, `[issue:12]`) or for a quick action (a line that starts with `/` and a word) is now shown as code, on GitHub too.
