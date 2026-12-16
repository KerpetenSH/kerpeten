---
"kerpeten": patch
---

Two different defects on the same lines, found by two parts of a large review, now both reach the judge: only findings that describe the same defect are merged, and the log holds every finding merged away. A file whose diff is cut before its last `\ No newline at end of file` marker now counts as not reviewed whole. A review whose model session could not start says so, and no longer claims that a session got a shortened list of files.
