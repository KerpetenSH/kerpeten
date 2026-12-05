---
"kerpeten": minor
---

The judge now gets everything the reviewer got about the change (judge prompt `v12`). With each finding it gets the title and the description of the merge request, the changed and the skipped files, the diff, the known findings, the rule files or `REVIEW.md` as on the target branch, the list of skills and the extra context. Until now it got only the finding and the diff of the finding's file. In a review in parts the judge gets the input of the part the finding comes from, and in a later run of a merge request it gets the diff of the new commits, as the reviewer does. A judge call sends more input tokens than before.
