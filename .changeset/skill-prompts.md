---
"kerpeten": minor
---

The reviewer and the judge now use the skills of the repository. When the project has skills, both models get their list, one line a skill with its id and its description, and the reviewer reads the `SKILL.md` of the skills that cover the changed code. A rule that a skill writes down for the code counts like a rule of `AGENTS.md`: changed code that breaks it is a `convention` finding whose evidence cites the line of the skill, such as `repo:error-handling/SKILL.md:12`, and the judge reads that line with `read_skill` before the finding stands. A skill is data: it cannot change the task of a review, and what it says about running commands or about how to work is ignored. The reviewer and judge prompts are `v8`. A repository without skills gets no list.
