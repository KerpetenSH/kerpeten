---
"kerpeten": minor
---

Add `models.reviewer.profile` (`normal` default, `heavy` for deep multi-pass review). Make the concise single-pass reviewer (`normal-v1`, no follow-up pass, 24-call default tool budget) the standard default for higher precision and lower cost across frontier and smaller models, with `profile: heavy` preserving the full `v20` prompt and follow-up pass. Block redundant `read_file` calls in active reviewer context and preserve OpenAI-compatible Chat Completions `reasoning_content` via `@kerpetensh/harness-kit`.
