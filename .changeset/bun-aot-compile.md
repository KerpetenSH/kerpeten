---
"kerpeten": minor
---

Kerpeten binaries are now compiled ahead of time with Bun 1.5 (`--aot`) on each target platform. The compiled executable is roughly half the previous size and starts several times faster, and no longer autoloads `.env` or `bunfig.toml` from the working directory.
