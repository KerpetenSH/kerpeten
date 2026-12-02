---
"kerpeten": patch
---

When a judge's model call fails before it has checked a finding, the finding is now left unjudged with the error `model_error: the judge's model step failed: …` instead of getting a verdict the judge never investigated. Kerpeten also moves to harness-kit 0.4.0, which keeps the prompt cache through to the final answer on the ChatGPT plan and the OpenAI Responses API and often saves the separate final call.
