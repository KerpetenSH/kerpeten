---
"kerpeten": minor
---

The reviewer and the judge can call the tools of your MCP servers. Name up to 16 tools under `tools` of a server in `.kerpeten.yml`, such as `tools: [search_docs, get_api_contract]`; only those tools reach the models, and a server without `tools` offers none. Kerpeten cannot see what a tool does: a listed tool does whatever the server lets it do, and that can change things on the server's side, so list only tools you are fine with a model calling. Tools are off while the configuration of a review comes from the change instead of the base branch, and in the `--read` permission group. The output and `--json` show which tools were offered, how often each was called, and which named tools were left out and why.
