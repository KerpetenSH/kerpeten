---
"kerpeten": minor
---

You can add reviews of your own to the normal one. Name them under `extra_reviews` in `.kerpeten.yml`, at most three, and give each a `prompt` that says what to look for, such as performance or tenant isolation. After the normal review each one reads the same change again in a session of its own. The judge answers only valid or not valid for its findings: there is no score and no threshold, so the quality of the comments depends on your prompt. Valid findings become comments with the name of the review, within limits of their own, and the summary comment says what came of every extra review and how many findings were left out as not valid. A defect the normal review already shows is not written again, and an extra review that fails never loses the normal findings. Each one costs about as much as another normal review. Without the key nothing changes, and the setting counts after it is merged into the target branch.
