---
"kerpeten": minor
---

`kerpeten collect` closes the loop with a Kerpeten backend. For each pull request or merge request of the project that was merged or closed, it sends what became of the findings: the code changed, the thread was resolved, or your team turned the finding down with a 👎 and why. The ones turned down on a merged one are not written again on the next. Run `kerpeten collect --pending` on a schedule, or `--mr <n>` for one. `kerpeten send-run --file <path>` sends the kept record of a review that could not reach the backend.
