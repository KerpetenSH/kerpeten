---
"kerpeten": minor
---

One reviewer session now reviews a whole change, and one judge session labels all its findings (reviewer and judge prompt `v13`). Until now a large change was split into parts that were each reviewed in a session of its own, four at a time, and every finding had a judge session of its own. Each of those sessions was sent the description of the change again, so a large review paid for the same input many times.

- **One session.** The reviewer gets the change once and then the diff of each part in a message of its own; the next part comes when it ends the part before it. The judge gets the change, the diff of a part, and then the findings of that part one after the other. The parts and the findings are worked through in order, so a large review takes longer than before, within the same `max_duration_minutes` and `max_judge_duration_minutes`. A model step that fails ends the session: the parts after it are listed as not reviewed, and the findings after it get a judge error.
- **`max_reviewer_parallel` and `max_judge_parallel`** now default to 1, which means one session. A higher number gives every part, or every finding, a session of its own again, with at most that many at a time. Set both to 4 for the earlier behaviour.
- **Compaction.** When a session reaches 80% of the context window of its model, the model writes a summary of its work, and the session goes on with the change, the part or finding it is on and that summary. The findings and labels already written are kept. The log line `session compacted` says when it happens, and `reviewer ended` and `judge stage ended` count it in `compactions`.
- **The size of the context window** comes from the new `context_window` of a model in `.kerpeten.yml` (in tokens, 16000 at least), or else from the provider: Anthropic and OpenRouter say it for a model. For another provider without `context_window`, Kerpeten takes 200000 tokens and the log line `context window` says so: set `context_window` for a model whose window differs.
- **The size of a part** now follows the context window: a part holds at most a quarter of it, and the diff of one file is cut at half of it, 400000 characters at most. With a window of 200000 tokens a part holds up to 150000 characters of diff, and a file's diff is cut at 300000 characters, where it was 400000.
- `max_tool_calls` and `max_judge_tool_calls` hold for each part and each finding, as before.
- With one reviewer session the notice `each reviewer session got ... changed files listed` is no longer printed: the session gets the diff of every part.
