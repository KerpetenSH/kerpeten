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

1. The **reviewer** reads the diff and traces the changes through your code. It revisits ranges without a finding and looks for independent failures in the same session.
2. The **judge** checks each claim against the code without seeing the proposed fix. Kerpeten scores the result.
3. The reviewer checks the proposed comments together in a separate session without tools. It can set aside preferences and incidental remarks. Verified project rules, open questions, scores and verdicts stay intact.

The extra checks use your existing models and can increase token usage. The final check appears as a separate `judge` usage entry with the reviewer's model. Run `kerpeten review --dry-run --json` to see all findings, including comments kept as `stored` with an `audit_reason` of `preference` or `incidental`.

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
export OPENROUTER_API_KEY="<your key>"   # for OpenRouter; other providers: see Models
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

The reviewer and the judge can use different models. The [ChatGPT example](examples/chatgpt.yml) pairs GPT-6.3 Astra with GPT-6 Luna at max effort. Use it as `.kerpeten.yml` after `kerpeten auth login` if your plan offers both models. By default, Kerpeten runs the `normal` reviewer profile (concise prompt, no follow-up pass, 24-call default tool budget) for high precision and lower cost across both frontier and smaller models; set `profile: heavy` on `models.reviewer` for the deeper multi-pass reviewer prompt and follow-up pass. Existing configurations keep their models and thresholds.

If the reviewer runs out of time or a follow-up fails, the report marks coverage as partial and keeps earlier findings. The final check skips incomplete reviews. If that check fails or exceeds its budget, Kerpeten logs the reason and keeps the scored findings.

## Platforms

Linux (x64, arm64) and macOS (Apple Silicon). Windows, Intel Macs and Alpine are not supported yet.

> **Status:** Early stage. Kerpeten runs on your machine or in your CI pipeline.

## Learn more

Full docs: **[kerpeten.sh/docs](https://kerpeten.sh/docs/)**

- [Configuration](https://kerpeten.sh/docs/configuration/): models, keys, language, limits, ignored files
- [Reviewing](https://kerpeten.sh/docs/reviewing/): how a review works, PR comments, later runs
- [CI](https://kerpeten.sh/docs/ci/): run Kerpeten in GitHub Actions or GitLab CI
- [ChatGPT plan](https://kerpeten.sh/docs/chatgpt-plan/): sign in and plan usage
- [Development](https://kerpeten.sh/docs/development/): build and run from source

## License

MIT, see [LICENSE](https://github.com/KerpetenSH/kerpeten/blob/master/LICENSE). Written by LibirSoft.
