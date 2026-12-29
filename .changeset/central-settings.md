---
"kerpeten": minor
---

A review of a pull request or merge request now takes the settings, review rules and skills your organization set in the Kerpeten backend. The repository's `.kerpeten.yml` stands over them, except for the settings the organization locked, which Kerpeten names in a warning; a repository without a `.kerpeten.yml` can be reviewed with the organization's settings alone. With `backend_only` the file of the repository does not count. The skills of the organization stand beside those of the repository, as `org:<name>`; when both have a skill of the same name, the organization's holds. An MCP server can no longer have the name `org`.
