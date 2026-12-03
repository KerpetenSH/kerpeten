---
"kerpeten": minor
---

A project can say how it wants to be reviewed in a `REVIEW.md` in the repository root: what to look at, what to leave out, what to report always. The reviewer gets it on every run. The file is read from the branch the change goes into, never from the change itself, so a pull request cannot set the instructions of its own review; a change that holds another `REVIEW.md` gets a warning. When `REVIEW.md` is there, `AGENTS.md` and `CLAUDE.md` are not read. A rule of `REVIEW.md` that the changed code breaks is a `convention` finding. A `REVIEW.md` that cannot be read, or that is longer than 40,000 characters, stops the review: it is never cut. The reviewer and judge prompts are `v7`.
