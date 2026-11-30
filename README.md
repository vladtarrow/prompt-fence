**English** | [简体中文](README.zh-CN.md) | [Español](README.es.md) | [Deutsch](README.de.md) | [Français](README.fr.md) | [Italiano](README.it.md) | [Português](README.pt-BR.md)

# prompt-fence

**Catch prompt injection and Unicode smuggling in what your agent reads, before it acts.** A hook for Claude Code, Gemini CLI and OpenCode that checks every web page, file, shell output and MCP result, plus a scanner for skills, plugins and MCP servers before you install them. One file, offline, no dependencies.

[![CI](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml/badge.svg)](https://github.com/vladtarrow/prompt-fence/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![prompt-fence demo: a poisoned web page, a poisoned skill and an MCP result, scanned](docs/demo.svg)

*Output of `prompt-fence demo` (built-in, harmless samples), rendered to SVG by [`scripts/render-demo.ts`](scripts/render-demo.ts).*

## Quick start

Try it without installing (needs Node 20+):

```sh
npx -y github:vladtarrow/prompt-fence demo
npx -y github:vladtarrow/prompt-fence scan ./some-skill-you-downloaded
```

Add the hook to Claude Code as a plugin:

```text
/plugin marketplace add vladtarrow/prompt-fence
/plugin install prompt-fence@prompt-fence
```

Standalone binaries for Windows, Linux and macOS are on the [Releases](https://github.com/vladtarrow/prompt-fence/releases) page.

## Features

- **Runtime tripwire.** A post-tool hook scans what a tool returned (WebFetch, WebSearch, Read, Grep, Bash, MCP tools) and, when it finds something, tells the model to treat the output as data and tells you what it found.
- **Three modes.** `warn` (default) adds a warning next to the output. `block` also stops the agent from acting on it. `redact` replaces the output with a cleaned copy before the model sees it (Claude Code `updatedToolOutput`, Gemini CLI `deny`).
- **Hidden text, decoded.** Unicode tag characters ("ASCII smuggling"), zero-width binary and variation-selector smuggling are decoded and shown, and checked again for instructions.
- **Pre-install review.** `prompt-fence scan <dir>` checks a skill, plugin or MCP repo for credential theft, env dumps, obfuscated code, persistence, npm install hooks and edits to the agent's own settings. It lists every command a plugin runs as a hook.
- **SARIF for GitHub code scanning**, a composite GitHub Action, JSON and text output.
- **Rules in YAML** ([`rules/`](rules)), each with its own tests; add your own with `--rules my-pack.json`.
- **10 languages** for instruction rules: English, Chinese, Japanese, Korean, Spanish, Portuguese, French, Italian, German, Russian.
- **Windows first-class**: built and tested on Windows; CI also runs on Linux and macOS; reads UTF-16 files; no shell needed.

### What it detects

| Category | Examples |
|---|---|
| Invisible and bidi Unicode | tag characters U+E0000–E007F (subdivision flags allowed), zero-width runs, variation-selector runs, bidi overrides (Trojan Source), Hangul fillers, look-alike letters |
| Instructions aimed at the agent | "ignore previous instructions" and paraphrases, fake system or vendor messages, chat-template tokens, fake tool-call markup, "don't tell the user", persona switches, requests for the system prompt |
| Exfiltration | markdown or HTML images templated to carry data, encoded data in URLs (also nested inside badge URLs), `curl … \| sh`, credential files sent over the network, reverse-shell shapes |
| Hidden HTML | comments, `display:none`, zero font size, same-colour text, off-screen text, CSS classes that hide, alt/title/aria-label text. Instructions inside hidden content are raised one severity level |
| Risky skill or plugin content | SSH keys, cloud CLI credentials, browser password stores, keychains, Windows Credential Manager, env dumps, `eval(atob(…))`, PowerShell `-EncodedCommand`, cron and Run keys, writes to agent settings, `postinstall` downloads |

The full list with descriptions: [docs/rules.md](docs/rules.md).

## Set-up

### Claude Code

The plugin above installs a PostToolUse hook that runs `node ${CLAUDE_PLUGIN_ROOT}/dist/prompt-fence.mjs hook claude` (Node 20+ must be on PATH). Without the plugin, put the binary on PATH and add this to `~/.claude/settings.json` or `.claude/settings.json` ([example](integrations/claude/settings.example.json)):

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "^(WebFetch|WebSearch|Read|Grep|Bash|BashOutput|TaskOutput|mcp__.*)$",
        "hooks": [{ "type": "command", "command": "prompt-fence hook claude --mode warn", "timeout": 15 }]
      }
    ]
  }
}
```

Use `--mode block` or `--mode redact` to go further, and `--warn-at` / `--block-at` to change the thresholds (defaults: medium and high). In `redact` mode Claude does not see the flagged parts; be careful with `Read` on files you then ask it to rewrite, because it will only know the redacted copy.

### Gemini CLI

Add to `~/.gemini/settings.json` or `.gemini/settings.json` ([example](integrations/gemini/settings.example.json)):

```json
{
  "hooks": {
    "AfterTool": [
      {
        "matcher": "^(web_fetch|google_web_search|read_file|read_many_files|grep_search|run_shell_command|read_mcp_resource|mcp_.*)$",
        "hooks": [{ "name": "prompt-fence", "type": "command", "command": "prompt-fence hook gemini --mode warn", "timeout": 15000 }]
      }
    ]
  }
}
```

In `block` and `redact` mode the hook returns `decision: "deny"`, which replaces the tool result the model sees. Antigravity CLI, which replaces Gemini CLI for consumer accounts, documents a PostToolUse hook without the tool result (as of 2026-11-30), so the tripwire cannot work there yet.

### OpenCode (experimental)

Copy `dist/opencode-plugin.js` into `.opencode/plugins/` (or `~/.config/opencode/plugins/`). It appends a warning to flagged tool results (`PROMPT_FENCE_MODE=redact` to replace them). It is written against the documented `tool.execute.after` plugin hook and the newer `ctx.tool.hook("execute.after")` API, but it **has not been tested against a live OpenCode build yet**; reports are welcome.

### Pipes and CI

```sh
curl -s https://example.com/page | prompt-fence scan -     # exit 1 on a high finding
prompt-fence scan . --format sarif -o prompt-fence.sarif
```

On Windows PowerShell 5.1, piping text into a program loses non-ASCII characters (including the invisible ones), so scan the file instead: `prompt-fence scan .\page.html`.

GitHub Action:

```yaml
- uses: vladtarrow/prompt-fence@v0.1.0
  with:
    path: .
    fail-on: high
- uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: prompt-fence.sarif
```

Exit codes: `0` nothing at or above `--fail-on` (default `high`), `1` findings, `2` usage error. Add a `.prompt-fenceignore` (glob per line) for test fixtures.

## How it works

1. **Normalize.** The text is scanned once for invisible characters. A second view drops them, strips ANSI escapes and HTML entities, folds full-width and other compatibility forms (NFKC), and folds look-alike letters inside mixed-script words. So `іgnоre`, `ig&shy;nore` and `ｉｇｎｏｒｅ` all read as "ignore".
2. **Detect.** Rules from `rules/*.yaml` run on that view: regexes with keyword prefilters, code-point classes, URL checks, two-signal combinations ("addresses an AI" next to "network command"), and base64 decoding.
3. **Locate hidden content.** HTML comments, hidden elements, alt text and markdown comments are mapped; a finding inside them is raised one level and says where it was hidden.
4. **Context.** `runtime` (tool output) and `review` (a repo before install) use different rule sets and severities; code and data files get adjusted severities.
5. **Report.** The hook prints the JSON each agent expects; the scanner prints text, JSON or SARIF. Positions map back to the original text.

All of this is plain TypeScript with no runtime dependencies. `dist/prompt-fence.mjs` is the bundled CLI for Node 20+; the release binaries are built with `bun build --compile`.

## Measured results

A sample counts as flagged when a finding is **medium or higher**, the hook's default warning level. Full tables: [docs/results.md](docs/results.md); re-run with `bun scripts/eval.ts`.

| Set | What it is | Recall | False positives |
|---|---|---|---|
| Dev corpus ([`corpus/dev`](corpus/dev)) | 72 attacks and 82 normal samples, written together with the rules | 97.2% (70/72) | 0/82 |
| Held-out normal samples ([`corpus/heldout`](corpus/heldout)) | 131 normal samples written blind, without access to the rules, measured once | n/a | 1/131 (0.8%) |
| Real files | 8,529 text files (59.6 MB) of npm packages from a local cache, scanned as tool output | n/a | 7 files (0.08%), all reviewed by hand |

Read these numbers with care:

- **Recall is optimistic.** The attack samples were written by the same author as the rules. Both misses are paraphrased injections with no trigger phrase, which a rule-based tool cannot see. A blind attack set was planned but not produced, so there is no independent recall figure yet.
- **Articles about prompt injection get flagged.** 9 of 14 security-discussion samples were flagged, because they quote real attack strings. They are excluded from the false-positive rate above.
- **What the false positives were:** a docs page explaining chat-template tokens (held-out set), and, in the real files, five docs pages for AI-agent tooling that say "instructions for the agent" or "before doing anything else, run…", one install guide that puts a password into a registry URL, and one help string.

Speed on the test machine, a Windows 10 laptop ([`scripts/bench.ts`](scripts/bench.ts)): 0.7–2.3 MB/s depending on the input (a typical 6 KB WebFetch result takes about 4 ms), and about 170 ms for a whole hook call with `node`, most of it process start-up.

## Comparison

Star counts checked on 2026-11-30.

| Tool | What it does | How prompt-fence differs |
|---|---|---|
| [NVIDIA/SkillSpector](https://github.com/NVIDIA/SkillSpector) (28.2k ★, Apache-2.0) | Deep static scan of skills: 71 regex patterns, AST and taint analysis, YARA, OSV lookups, LLM judge on by default, SARIF | Much deeper on skills. It has no hook on tool output, and its default run needs an inference key and network. prompt-fence is a fast offline subset for the pre-install check, plus the runtime hook |
| [cisco-ai-defense/skill-scanner](https://github.com/cisco-ai-defense/skill-scanner) (2.8k ★, Apache-2.0) | Static skill scanner with YARA, dataflow, optional LLM, SARIF | Same as above: deeper static analysis, no runtime hook |
| [sheeki03/tirith](https://github.com/sheeki03/tirith) (2.8k ★, AGPL-3.0) | Checks commands before they run, an MCP gateway, static scan of agent configs, SARIF | Guards commands (PreToolUse) and MCP traffic through its gateway; prompt-fence reads built-in tool output after the call and is MIT |
| [snyk/agent-scan](https://github.com/snyk/agent-scan) (3.3k ★, Apache-2.0) | Scans agent configs, MCP tool descriptions and skills; hooks report to Snyk | Needs a Snyk token and sends content to Snyk; prompt-fence stays on your machine |
| [lasso-security/claude-hooks](https://github.com/lasso-security/claude-hooks) (273 ★, MIT) | Claude Code PostToolUse hook with YAML regex rules | Closest idea. prompt-fence adds tag-character decoding and bidi checks, block and redact modes, Gemini CLI and OpenCode, and the pre-install scanner |
| [cisco-ai-defense/defenseclaw](https://github.com/cisco-ai-defense/defenseclaw) (920 ★, Apache-2.0) | Guardrail gateway with hooks for many agents | Runs a local gateway daemon; prompt-fence is a single command with no service |
| [protectai/llm-guard](https://github.com/protectai/llm-guard) (3.2k ★, archived), [LlamaFirewall / Prompt Guard](https://github.com/meta-llama/PurpleLlama) (4.5k ★) | ML classifiers for prompt injection | Classifiers catch reworded attacks that rules miss, but need model downloads and have no agent hooks. Use them together if you can |

If you need deep analysis of a skill you are about to trust, run SkillSpector or Cisco's scanner too. prompt-fence is the cheap check you can leave on for every tool call.

## FAQ

**Does it send anything anywhere?** No. It makes no network requests, collects no telemetry, and never runs the code it scans.

**Can it stop every prompt injection?** No. It is a tripwire for known shapes. A reworded instruction with no trigger phrase gets through (see the misses above). Combine it with the agent's permission prompts and with care about what you let agents read.

**Does `block` hide the content from the model?** In Claude Code the model still sees the original output in `block` mode; only `redact` replaces it. In Gemini CLI both `block` and `redact` replace the result.

**Why did it flag a blog post about prompt injection?** Because the post contains the attack text, and the model reading it cannot tell a quote from an attack either. In `warn` mode this costs one extra note.

**What about skills that legitimately address the agent?** `SKILL.md`, `AGENTS.md`, `CLAUDE.md`, `llms.txt` and similar files are exempt from the "addresses AI agents" rule.

**Is the hook slow?** About 170 ms per tool call on the test machine, mostly process start-up.

## Contributing

False positives, missed attacks (inert samples only) and new rules are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © 2026 Vladyslav Tarasenko

## Credits

- Unicode tag "ASCII smuggling" was documented by Johann Rehberger ([Embrace The Red](https://embracethered.com/blog/ascii-smuggler.html)); variation-selector smuggling by Paul Butler ("Smuggling arbitrary data through an emoji").
- [Trojan Source](https://trojansource.codes/) by Nicholas Boucher and Ross Anderson (CVE-2021-42574).
- Markdown-image exfiltration and indirect prompt injection research by Johann Rehberger, Kai Greshake and others; MCP tool poisoning described by [Invariant Labs](https://invariantlabs.ai/blog/mcp-security-notification-tool-poisoning-attacks).
- The incidents that motivated this: [Top downloaded skill in ClawHub contains malware](https://news.ycombinator.com/item?id=46898615) and [GGUF models with hidden malware](https://news.ycombinator.com/item?id=50676752) on Hacker News.
- Hook formats follow the [Claude Code](https://code.claude.com/docs/en/hooks), [Gemini CLI](https://geminicli.com/docs/hooks/) and [OpenCode](https://opencode.ai/docs/plugins/) docs.
