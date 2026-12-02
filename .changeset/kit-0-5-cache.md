---
"kerpeten": patch
---

Move to harness-kit 0.5.0. Reviews with the `openai` provider on OpenAI's own endpoint and with the `openrouter` provider now keep more of the prompt in the provider's cache: GPT-5.6 and later models share the cached system prompt across parallel sessions, earlier OpenAI models carry a per-session cache key, and OpenRouter keeps a session on one upstream provider and no longer sends more cache marks than Anthropic models accept.
