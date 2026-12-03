---
"kerpeten": minor
---

Kerpeten reads Agent Skills from the repository. A folder with a `SKILL.md` under `.kerpeten/skills`, or under the folders that `skills.paths` in `.kerpeten.yml` names, is a skill, read as the branch the change goes into has it. The reviewer and the judge get a `read_skill` tool, and the output of a review says which skills there were, which were read, why one was left out and which source could not list its skills. The prompts do not speak of skills yet.
