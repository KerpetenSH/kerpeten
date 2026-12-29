---
"kerpeten": minor
---

A review that writes its comments now keeps a record of the run: every finding with its labels and score, also the ones that were not written, the models, the token usage and the time. It is a JSON file in `~/.config/kerpeten/runs/`; a dry run makes none. When you have a Kerpeten backend, the record is sent there too. Set its address and token with `KERPETEN_BACKEND_URL` and `KERPETEN_BACKEND_TOKEN`, for example as secrets of your CI, or write both into `~/.config/kerpeten/backend.json`. A backend that goes away during the review does not change how it ends: the file stays. The key `backend` in `.kerpeten.yml`, which did nothing, is gone: a file that has it is refused, so remove the key.
