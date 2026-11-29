---
"kerpeten": minor
---

A review now skips mechanical files under any `.kerpeten.yml`: lockfiles, minified files and their source maps, snapshot files, generated files and files git calls binary. Their diff is not sent to the models; the output lists them under `skipped files` (`skipped_files` in `--json`) with the rule that skipped each, and the reviewer is told their names. `ignore` now adds to these built-in rules, and the new `include` list brings a file back: a file that matches `include` is always reviewed. Upgrade note: more files are skipped than before, for everyone, and `ignore: []` no longer means "review everything"; write `include: ["**"]` for that.
