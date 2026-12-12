# Astra review experiments

Run the usual review command from this checkout with the variables below. Unset both for the control. Use the same commit, PR, explicit model effort, part size, deadlines and scoring dataset for every arm.

| Variable | Effect |
| --- | --- |
| `KERPETEN_ASTRA_REVIEW=context` | Ask for a consumer check when a grep hit outside the changed files has not been read, or no external file has been read at all. |
| `KERPETEN_ASTRA_REVIEW=hunks` | Revisit up to twelve finding locations for independent defects, without repository calls. Skip an empty notebook. |
| `KERPETEN_ASTRA_REVIEW=both` | Combine eligible checks into one extra assignment per successful session. |
| `KERPETEN_ASTRA_JUDGE=1` | Omit the proposed fix, ask for narrow expandable reads, and put evidence and rationale before the verdict in the tool schema. Validation and publishing rules still apply. |

Run the reviewer arms separately first, then compare the winning arm with and without the compact judge. For example, prefix the existing command with `KERPETEN_ASTRA_REVIEW=both KERPETEN_ASTRA_JUDGE=1`.

The extra assignment reuses the live session with a separate notebook. It shares the deadline and can spend at most three remaining repository calls from the last part. One search and two reads are requested, not individually enforced. External hits are hints, not proof of a dependency. Up to six unread locations are shown. A model can still decline to investigate.

Use `astra finding` (round, file, line and SHA-256 of the parsed finding) to compare candidates before consolidation. `astra ended` reports incremental model usage, exact repeats of first-pass findings, and any early stop of the optional pass. These tokens are already included in reviewer totals. A failed optional model step does not invalidate a completed first pass. `astra skipped` marks a session without eligible work.

Compare unique matches gained **and lost**, precision, F2, comments per PR and total cost per match. A new notebook entry is not necessarily a published or correct finding.
