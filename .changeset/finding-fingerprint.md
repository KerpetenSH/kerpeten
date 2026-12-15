---
"kerpeten": minor
---

Every finding now has a fingerprint: a SHA-256 of its file path, its category and the text of its lines at the head commit, with no line numbers in it. The same lines keep the same fingerprint when they move up or down in the file or only their indentation changes. `review --json` shows it as `fingerprint` on each finding; the text output is unchanged.
