---
"kerpeten": minor
---

Kerpeten reads Agent Skills from the repository. A folder with a `SKILL.md` under `.kerpeten/skills`, or under the folders that `skills.paths` in `.kerpeten.yml` names, is a skill, read as the branch the change goes into has it. The reviewer and the judge get a `read_skill` tool, and the output of a review says which skills there were, which were read, why one was left out and which source could not list its skills. The prompts do not speak of skills yet.

A review reads its `.kerpeten.yml` from the commit of the branch the change goes into, not from the change, so a change cannot weaken its own review. When that commit has no usable file, the review takes the file of the change and says why. A change that edits the file is told so in the log, in the new `config` key of the JSON output and in the summary comment.

On GitLab the base commit of a merge request is now the commit of its target branch, the one GitLab names as `diff_refs.start_sha`, and no longer the merge base. That commit is the last one of the target branch at the time the merge request's branch was last pushed. `REVIEW.md`, the skills and `.kerpeten.yml` are read from it, so a merge request that left its target branch long ago is no longer reviewed with the files of the commit it left, and `merge_request.base_sha` of the JSON output names that commit. A git that cannot read the base commit stops the review instead of giving way to the file of the change.
