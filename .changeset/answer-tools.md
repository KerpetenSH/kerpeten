---
"kerpeten": minor
---

New prompt versions: reviewer v5 and judge v6. The model writes its answer with tools while it works, instead of in a separate final request.

- The reviewer gets three more tools: `save_finding` saves one confirmed finding, `list_findings` shows the saved ones with their numbers, and `remove_finding` takes one back. The review's findings are the saved ones. The model no longer has to keep its findings in mind until the end and write them out again.
- The judge gets `submit_verdict`, which records its labels; a later call replaces the earlier one. A judge that submits nothing gives a judge error. A verdict submitted before a later model step fails is kept.
- No request sends an answer format and there is no final call, so every provider keeps the whole conversation in its prompt cache, and the model can write plain text beside its tool calls. In a measured review on Claude Sonnet 5.5 the cost fell by about a third against 0.7.1 (the final call was 43-45% of its cost), with 79% of the input read from the cache instead of 56%.
- Calls of these tools do not count toward `tool_call_budget`. When the budget runs out, the model gets one more step in which only they run, so it can still save what it confirmed.
- A reviewer whose model step fails before it saved a finding gives no result, not an empty review; the error is the failed step's error.
- A reply that is cut off at `max_output_tokens` before the model called a tool or finished it counts as a failed step: the review keeps the findings saved so far and says that it was cut short, and with none saved it gives no result. Seen with GLM-5.4 at 16,000 output tokens, where both parts of a review ended this way and looked like a clean review with no findings. Raise `max_output_tokens` when this error shows.
- The last line of the reviewer's and the judge's input no longer says that a structured result is asked for afterwards.
- The language section of both prompts no longer suggests that the comment language differs from English. With the tag `en`, Claude Sonnet 5.5 wrote the judge's rationale in German, French or Portuguese in three of seven findings.
- The closing reply of both roles is the single word `Done`. Nobody reads it, since the answer is in the tools, and on Claude Sonnet 5.5 the closing replies were 20% of the reviewer's and 16% of the judge's output tokens.
- Earlier prompt versions keep their final call unchanged.
