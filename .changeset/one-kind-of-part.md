---
"kerpeten": minor
---

Test files are no longer reviewed in parts of their own. A review now fills its parts with code and test files together, in folder order, so a test is read beside the code of its folder and a change of code and tests that fits the budget is one part. A part has no `kind` any more: the text output prints `part 1/2, 3 files`, and the `parts` of `--json` have no `kind` field. The `tests` key of `.kerpeten.yml` is no longer read, and a file that still sets it stops the review with an error that says so: remove the key.
