# Changelog

## 0.1.0 - 2026-11-30

First release.

- `prompt-fence scan <path>`: review a skill, plugin or MCP repo before installing it; text, JSON and SARIF output.
- `prompt-fence scan -`: scan text from stdin.
- `prompt-fence hook claude`: Claude Code PostToolUse hook (warn, block or redact).
- `prompt-fence hook gemini`: Gemini CLI AfterTool hook (warn, block or redact).
- OpenCode plugin (experimental, `dist/opencode-plugin.js`).
- Detectors: Unicode tag characters (decoded), zero-width and variation-selector smuggling (decoded), bidi overrides, Hangul fillers, look-alike letters; instruction overrides in 10 languages, fake system and tool-call markup, concealment, persona switches; exfiltration through image and link URLs, encoded URL data, pipe-to-shell, credential files sent over the network; hidden HTML (comments, hidden elements, same-colour text, alt text); risky skill code (credential stores, env dumps, obfuscated exec, persistence, agent-settings tampering, npm install hooks).
- Rules live in `rules/*.yaml`; add your own packs with `--rules`.
- Binaries for Windows, Linux and macOS on the GitHub release.
