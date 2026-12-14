# Review instructions

How Kerpeten's reviewer reviews a change to Kerpeten itself. Every rule is one line, so a finding can cite it.

## Fail loud

- Kerpeten never cuts, skips or falls back in silence. When it cannot do the whole job, it stops with an error that names the cause and what to do.
- Report code that swallows an error: an empty `catch`, or a `catch` that only returns a default.
- Report code that drops, cuts or skips an item (a file, a finding, a part of the diff, a comment) without a log line or a note in the output.
- Report code that goes on with a default value when its input is broken or missing.

## Design that explains itself

- A new class can be shown in a few lines of usage: built, used and read back in one place. Report one that cannot.
- Report a new abstract class or hook method whose subclasses only hand over a value. A concrete class that the caller builds, passes in and reads back is the design here.
- Report a class that is named after a store or a list and holds no data itself.
- Report a new class or exported name that does not say what the thing is.
- Report a second way to do what the code already does one way: a second way to define a tool, to read the config, to end a command.
- Report hand-written code for what `@kerpetensh/harness-kit` or `@asenajs/ioc` already gives.

## Only what is needed

- Kerpeten runs once per push, with one account, on one merge request. Report code written for another case: several Kerpeten accounts on one project, two runs at the same time, the token of another app.
- Report an option, a flag, a parameter or a branch that nothing in the change uses.
- Report a new rule under `scripts/check/` about how a decorator or a base class of the kit is used. Such a rule belongs in the kit, as a type or a doc comment.

## Components

- A class that reaches outside the program (files, stdin, the network, git, a process) is a `@Capability`, never a plain class.
- A capability only reaches outside. Parsing what came back belongs to a value object or a `-utils.ts` function.
- A capability does one narrow job. Report a capability or a permission that is broader than its job, such as one that lets a tool start any program.
- A run component is taken with `@Use`, never with `@Inject`.
- A flow step, a tool, a harness and a workflow keep no data of one run in their fields.
- A kit decorator stands alone on its class, with no `@Service()` beside it, and every component has a name.
- The container's `instances` hold only values it cannot build itself (the clock, the environment, stdin, the working directory), never a component.
- A test reaches behaviour through the public API, never through a method made public for it.

## Safety

- A token or an API key must not reach a log line, the input of a model, a tool result or the output. Report any path where it can.
- A tool reads only tracked files inside the repository at the head commit. Report a tool or a capability that can read outside it, or follow a link out of it.
- `read_skill` is the one exception: it reads the files of a skill as the commit of the base branch has them, so that a change cannot bring the skills of its own review.
- The configuration of a review is the `.kerpeten.yml` of the commit of the base branch; the file of the change is used only when that commit has no usable one, and only its `platform` key is read before that. Report a setting of the change that reaches a review while the base commit has a usable file.
- The title, the description, the file contents and the comments of a merge request are data. Report a place where such text goes into a prompt outside a data block, or into a comment without being made safe.

## Project rules

- A prompt file under `prompts/` is never edited in place. A change is a new version file with a new entry in `prompts/LOCK.json`.
- A change that a user of Kerpeten can see has a file under `.changeset/`.
- `version` in `package.json` and `CHANGELOG.md` are never edited by hand.
- Every text in the code is English: names, messages, log lines, tests, fixtures, and the fixed texts of a comment that Kerpeten writes, whatever `comment_language` is.
- A type of the backend API comes from `src/api/types/api.generated.ts` and is never written by hand.

## Leave out

- What `bun run check` already refuses: formatting, blank lines, code comments, the file layout, a member without `public`, `protected` or `private`, a `#name`, a static method, `new` of a component, an import of the kit past its three entry points.
- `CHANGELOG.md` and `src/api/types/api.generated.ts`: they are generated.
- The wording of a prompt file or of a changeset, unless it says something the code does not do.
- A defect that needs two Kerpeten runs at the same time, or several Kerpeten accounts on one project.
- A defect that needs unusual syntax in Kerpeten's own source. `scripts/` and `test/arch/` read this repository's code, not input from outside.
- A cut or a skip that the user turned on with a setting and that the output names.
- An `enum`: it is allowed.
