---
"kerpeten": minor
---

A review now writes fewer comments for the same findings, and its priorities are lower for defects that need a rare condition (judge prompt `v15`).

- **Labels.** `data_loss` now means the loss of data that was already stored; a file that is changed or refused while it comes in is `broken` or `degraded`. The new `trigger: extreme` is for a defect that needs several rare conditions at once, and the new `origin: worsened` for a defect that was there before and that the change made worse.
- **Priority.** A finding is `P0` only with `trigger: normal`. A `security_vuln`, `data_loss` or `broken_core` finding is `P1` with an unusual or unknown trigger and `P2` with an extreme one; a `broken` finding with an extreme trigger is `P3`.
- **Score.** New keys under `scoring` in `.kerpeten.yml`: `trigger_penalty.extreme` (default 50) and `origin_penalty` (`worsened` 10, `pre_existing` 20). A `worsened` finding is written in the summary, never inline, as a `pre_existing` one is.
- **Summary limit.** The new `limits.max_summary_comments` (default 10) caps the findings in the summary. The ones with the highest score stay, the rest are stored, and the summary says how many were left out.
- **Duplicates.** Before the judge runs, one model call merges findings that name the same cause and the same fix. It runs only when a review has more than one finding, and when it fails the findings go to the judge unmerged.
