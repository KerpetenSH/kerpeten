---
"kerpeten": minor
---

New prompt versions: reviewer v5 and judge v6. The model writes its answer with tools while it works, instead of in a separate final request.

- The reviewer gets three more tools: `save_finding` saves one confirmed finding, `list_findings` shows the saved ones with their numbers, and `remove_finding` takes one back. The review's findings are the saved ones. The model no longer has to keep its findings in mind until the end and write them out again.
- The judge gets `submit_verdict`, which records its labels; a later call replaces the earlier one. A judge that submits nothing gives a judge error.
- No request sends an answer format and there is no final call, so every provider keeps the whole conversation in its prompt cache, and the model can write plain text beside its tool calls. In a measured review on Claude Sonnet 5.5 the reviewer found the known defect in two of three runs (the earlier "keep it in mind" try: none of three) at about half the cost of reviewer v4.
- Calls of these tools do not count toward `tool_call_budget`. When the budget runs out, the model gets one more step in which only they run, so it can still save what it confirmed.
- A reviewer whose model step fails before it saved a finding gives no result, not an empty review; the error is the failed step's error.
- The last line of the reviewer's and the judge's input no longer says that a structured result is asked for afterwards.
- Earlier prompt versions keep their final call unchanged.
