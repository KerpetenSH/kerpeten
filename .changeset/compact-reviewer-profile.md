---
"kerpeten": minor
---

Add `models.reviewer.profile: compact` for smaller and non-frontier reviewer models, with a shorter reviewer prompt, no follow-up pass, and a 24-call default tool budget. Block redundant `read_file` calls in active reviewer context and preserve OpenAI-compatible Chat Completions `reasoning_content` via `@kerpetensh/harness-kit`.
