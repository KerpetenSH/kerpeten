---
"kerpeten": minor
---

A project can say how it wants to be reviewed in a `REVIEW.md` in the repository root: what to look at, what to leave out, what to report always. The reviewer gets it on every run. When `REVIEW.md` is there, `AGENTS.md` and `CLAUDE.md` are not read. A rule of `REVIEW.md` that the changed code breaks is a `convention` finding. A tracked `REVIEW.md` that cannot be read stops the review. The reviewer and judge prompts are `v7`.
