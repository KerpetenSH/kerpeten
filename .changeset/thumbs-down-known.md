---
"kerpeten": minor
---

A 👎 on a line comment of Kerpeten now works. When the same finding comes back in a later run of the same pull request or merge request, Kerpeten leaves it out: it writes no line comment for it, does not list it in the summary and does not send it to the judge. `review --json` lists it with `action: "suppressed_known"` and the `comment_ref` of the earlier comment, and the text output and the summary comment count these findings. The replies under that comment are given to the reviewer as the reason. Take the 👎 back and the finding counts again in the next run. On GitLab every skin tone of 👎 counts. Line comments now carry the fingerprint of their finding in their marker; comments written by older versions are still read. When the 👎 cannot be read, the review goes on with a warning and writes no second comment for those findings.
