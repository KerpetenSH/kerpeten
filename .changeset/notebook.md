---
"kerpeten": minor
---

New prompt versions: reviewer v5 and judge v6. The model writes its answer into a notebook while it works, instead of in a separate final request.

- Both roles get a notebook with three tools: `write_note` writes a note under a short key and replaces the note that key already holds, `list_notes` shows the keys, and `remove_note` takes a note out.
- For the reviewer each note is one confirmed finding, and the review's findings are the notes in the notebook. The model no longer has to keep its findings in mind until the end and write them out again.
- The judge's notebook takes one note, its labels. Writing it ends the judge's run: accepted labels are final, and no closing reply is asked for, which saves one model call per finding. A judge that ends with an empty notebook gives a judge error.
- No request sends an answer format and there is no final call, so every provider keeps the whole conversation in its prompt cache, and the model can write plain text beside its tool calls. In a measured review on Claude Sonnet 5.5 the cost fell by about a third against 0.7.1 (the final call was 43-45% of its cost), with 79% of the input read from the cache instead of 56%. That was measured with tools named `save_finding` and `submit_verdict`; the notebook does the same work under the names above.
- Calls of the notebook tools do not count toward `tool_call_budget`. When the budget runs out, the model gets one more step in which only they run, so it can still write what it confirmed.
- A reviewer whose model step fails before it wrote a finding gives no result, not an empty review; the error is the failed step's error.
- A reply that is cut off at `max_output_tokens` before the model called a tool or finished it counts as a failed step: the review keeps the findings written so far and says that it was cut short, and with none written it gives no result. Seen with GLM-5.4 at 16,000 output tokens, where both parts of a review ended this way and looked like a clean review with no findings. Raise `max_output_tokens` when this error shows.
- The last line of the reviewer's and the judge's input no longer says that a structured result is asked for afterwards.
- The language section of both prompts no longer suggests that the comment language differs from English. With the tag `en`, Claude Sonnet 5.5 wrote the judge's rationale in German, French or Portuguese in three of seven findings.
- The reviewer's closing reply is the single word `Done`. Nobody reads it, since the findings are in the notebook, and on Claude Sonnet 5.5 the closing replies were 20% of the reviewer's output tokens.
- The earlier prompt files (reviewer v1 to v4, judge v1 to v5) are removed, and with them the final call: each role has one prompt.
