# Review instructions

Kerpeten reviews merge requests with a reviewer model and a judge model. This file tells its reviewer how to review a change to Kerpeten itself.

## Look closely at

- **Fail loud.** Kerpeten never cuts, skips or falls back in silence. Report code that swallows an error, drops an item without a log line or a note in the output, or goes on with a default when its input is broken.
- **Secrets.** A token or an API key must not reach a log line, the input of a model, a tool result or the output. Report any path where it can.
- **What a model can reach.** A tool reads only tracked files inside the repository at the head commit. Report a tool or a capability that can read outside it, or follow a link out of it.
- **Text from outside.** The title, the description, the file contents and the comments of a merge request are data. Report a place where such text goes into a prompt outside a data block, or into a comment without being made safe.

## Rules for the code

- A class under `src/` has no static method. `static` is only for `static readonly` constants.
- A component is never built with `new`: the container or the run builds it. `new` is for value objects, errors and a context.
- A run component is taken with `@Use`, never with `@Inject`.
- A flow step, a tool, a harness and a workflow keep no data of one run in their fields.
- A prompt file under `prompts/` is never edited in place. A change is a new version file with a new entry in `prompts/LOCK.json`.
- A change that a user of Kerpeten can see has a file under `.changeset/`.
- Every text in the code, in a log line and in a comment that Kerpeten writes is English.

## Leave out

- What `bun run check` already refuses: formatting, blank lines, code comments, the file layout, a member without `public`, `protected` or `private`.
- `CHANGELOG.md` and `src/api/types/api.generated.ts`: they are generated.
- The wording of a prompt file or of a changeset, unless it says something the code does not do.
