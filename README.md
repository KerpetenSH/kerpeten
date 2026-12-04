<p align="center">
  <img src="https://raw.githubusercontent.com/KerpetenSH/kerpeten/master/.github/assets/logo.png" alt="Kerpeten logo" width="128">
</p>
<h1 align="center">Kerpeten</h1>
<p align="center"><b>AI code review in your terminal, where a second model checks every finding.</b></p>
<p align="center">
  <a href="https://www.npmjs.com/package/kerpeten"><img alt="npm" src="https://img.shields.io/npm/v/kerpeten?style=flat-square"></a>
  <a href="https://github.com/KerpetenSH/kerpeten/actions/workflows/release.yml"><img alt="ci" src="https://img.shields.io/github/actions/workflow/status/KerpetenSH/kerpeten/release.yml?branch=master&style=flat-square&label=ci"></a>
  <a href="https://github.com/KerpetenSH/kerpeten/blob/master/LICENSE"><img alt="license" src="https://img.shields.io/npm/l/kerpeten?style=flat-square"></a>
</p>

## What is it?

Kerpeten reviews the changes on your branch and tells you what is wrong with them.

1. A **reviewer** model reads your change and looks for bugs.
2. A **judge** model checks each finding against the code and tries to prove it wrong.
3. You get only what survives, each with a score and a fix.

Fewer false alarms, because every finding is checked twice.

## Why Kerpeten?

- **Checked findings.** A finding the judge refutes gets a score of 0.
- **Read-only.** The models can read your code. They cannot change files or run commands.
- **Any model.** A local model (Ollama, LM Studio, llama.cpp, vLLM), any model on OpenRouter, Anthropic, OpenAI or your ChatGPT plan.
- **Your rules.** Breaking a rule in `AGENTS.md` or `CLAUDE.md` is a finding too.
- **Comments on your PR.** Works with GitHub pull requests and GitLab merge requests.

## Quick start

```sh
npm install -g kerpeten     # also needs ripgrep (rg) on your PATH
cd your-repository
kerpeten init               # pick your models, writes .kerpeten.yml
export OPENROUTER_API_KEY="<your key>"   # or a local model, see Models
kerpeten review --dry-run   # review your branch, print the findings
```

That's it. Nothing is written anywhere with `--dry-run`.

## What you get

```text
- src/flows/partialRefund.ts:10 [bug] The handling fee is not rounded down to whole cents.
  verdict verified, priority P1, score 75
  For a request of 100 cents the flow returns 98.5 cents instead of 99.
  fix Round the handling fee down to whole cents before you take it from the refund.
```

## Common commands

| Command | What it does |
| --- | --- |
| `kerpeten init` | Sets up Kerpeten in your repository |
| `kerpeten review --dry-run` | Reviews your branch and prints the findings |
| `kerpeten review --mr 12` | Reviews PR/MR #12 and posts comments on it |
| `kerpeten review --mr 12 --full` | Reviews the whole PR again, not only new commits |
| `kerpeten auth login` | Signs in with your ChatGPT plan |

Posting comments uses the GitHub CLI (`gh`) or the GitLab CLI (`glab`).

## Models

| Provider | You need |
| --- | --- |
| `anthropic` | `ANTHROPIC_API_KEY` |
| `openai` | `OPENAI_API_KEY` |
| `openrouter` | `OPENROUTER_API_KEY` |
| `chatgpt` | `kerpeten auth login` |
| A local model | A server on your machine that speaks the OpenAI API, such as Ollama or LM Studio |

A local model is set by hand in `.kerpeten.yml`. For Ollama:

```yaml
models:
  reviewer: { provider: openai, model: qwen3-coder, base_url: "http://localhost:11434/v1", api_key_env: LOCAL_API_KEY }
  judge: { provider: openai, model: qwen3-coder, base_url: "http://localhost:11434/v1", api_key_env: LOCAL_API_KEY }
```

```sh
export LOCAL_API_KEY=local   # the server does not check it, but it must not be empty
export KERPETEN_TRUSTED_ENDPOINTS=LOCAL_API_KEY=http://localhost:11434/v1
```

The reviewer and the judge can use different models.

## Platforms

Linux (x64, arm64) and macOS (Apple Silicon). Windows, Intel Macs and Alpine are not supported yet.

> **Status:** Early stage. Kerpeten runs on your machine or in your CI pipeline.

## Judge on and off

A measurement of what the judge changes. Kerpeten reviewed one large pull request 20 times, 10 runs with the judge and 10 runs without it, and every finding was then checked against the code.

| What | Value |
| --- | --- |
| Pull request | [#22](https://github.com/KerpetenSH/kerpeten/pull/22): 59 files, 5,448 lines added |
| Reviewer | `gpt-6.2-sol` on a ChatGPT plan, `effort` not set |
| Judge | `gpt-6-luna` on a ChatGPT plan, `effort` not set |
| Runs | 10 with the judge, 10 without it |

| For one run | Without the judge | With the judge |
| --- | --- | --- |
| Findings written | 7.1 (5 to 10) | 6.4 (4 to 8) |
| Real | 6.1 (4 to 8) | 4.8 (3 to 6) |
| Wrong | 0.5 (0 to 2) | 0.9 (0 to 3) |
| Unclear | 0.5 (0 to 2) | 0.7 (0 to 2) |
| Time, median | 69 s | 89 s |
| Input tokens | 588,000 | 818,000 |

The reviewer is the same in both columns, and its findings change from run to run. What the judge did shows in the runs with the judge: the reviewer gave 55 real findings and 10 wrong ones there. The judge kept 1 of the wrong ones and 7 of the real ones out of the review.

In this test the judge did not lower the share of wrong findings. It is one pull request and one pair of models. [Judge on and off](https://kerpeten.sh/docs/judge-measurement/) has every run, every finding and how each one was checked.

## Learn more

Full docs: **[kerpeten.sh/docs](https://kerpeten.sh/docs/)**

- [Configuration](https://kerpeten.sh/docs/configuration/): models, keys, language, limits, ignored files
- [Reviewing](https://kerpeten.sh/docs/reviewing/): how a review works, PR comments, later runs
- [CI](https://kerpeten.sh/docs/ci/): run Kerpeten in GitHub Actions or GitLab CI
- [ChatGPT plan](https://kerpeten.sh/docs/chatgpt-plan/): sign in and plan usage
- [Judge on and off](https://kerpeten.sh/docs/judge-measurement/): what the judge changed in a test of 20 runs
- [Development](https://kerpeten.sh/docs/development/): build and run from source

## License

MIT, see [LICENSE](https://github.com/KerpetenSH/kerpeten/blob/master/LICENSE). Written by LibirSoft.
