---
"kerpeten": minor
---

Reviews can use the skills of MCP servers. List up to five servers under `mcp` in `.kerpeten.yml`, each with a `name`, an HTTPS `url` and, when the server needs one, `token_env`, the variable that holds its token. Kerpeten connects only to a server you trust: add `<token_env>=<url>` (or `MCP=<url>` for a server without a token) to `KERPETEN_TRUSTED_ENDPOINTS`. The skills of the servers are listed beside the repository's, as `<name>:<path>`. A server that cannot be reached is left out and the review goes on; the output says which servers connected, how many skills each gave and why one was left out.
