---
"kerpeten": minor
---

`kerpeten review` without `--mr` takes the pull request or merge request number from CI: in a GitHub Actions job for a `pull_request` or `pull_request_target` event, and in a GitLab merge request pipeline (`CI_MERGE_REQUEST_IID`). An explicit `--mr` still wins.
