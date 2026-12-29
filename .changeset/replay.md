---
"kerpeten": minor
---

`kerpeten replay --run <id> --mr <n>` writes the comments of an earlier review to a pull request or merge request again, from the record the Kerpeten backend holds, and calls no model. Use it when a project moved from GitHub to GitLab or the other way, or when the comments of a review were lost. The merge request has to contain the commit the run reviewed. A finding that already has a comment there is not written twice, and one in a file that changed since goes to the summary. `--dry-run` shows the comments and writes nothing.
