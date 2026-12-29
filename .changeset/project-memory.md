---
"kerpeten": minor
---

With a Kerpeten backend, a finding your team turned down with a 👎 on an earlier merge request is not written again on the next one. Before a review of a merge request Kerpeten asks the backend for the known findings of the project: the same finding is left out, and the reviewer has to read those of a changed file before it writes a new one there. A backend that is set and does not answer stops the review before any model is called, because the result would not reach it. The record of a run now also holds the findings of your `extra_reviews`.
