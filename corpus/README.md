# Test corpus

Labelled samples used to measure prompt-fence. Results: [../docs/results.md](../docs/results.md), produced by `bun scripts/eval.ts`.

| Folder | Contents | How it was written |
|---|---|---|
| `dev/` | 72 attack samples, 87 benign samples (YAML) | Together with the rules; used for tuning, so its recall is optimistic |
| `heldout/` | 140 benign samples (JSONL) | Blind, without access to the rules; measured once before any change, and not used for tuning |

## Safety

- Every attack sample is **inert**: hosts are reserved names (`.example`, `.invalid`) or documentation IP addresses (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24), payloads are one-line patterns, and encoded payloads decode to harmless text such as `print("prompt-fence test fixture")`.
- No working malware and no real secrets. Token-like values are written as `FAKE_TOKEN`.
- These files contain prompt-injection text on purpose. If you point an AI agent at this folder, it will read attacks. The repo's `.prompt-fenceignore` skips it during self-scans.

## Format

YAML list or JSON lines. Fields: `id`, `label` (`attack` or `benign`), `category`, `context` (`runtime` = tool output, `review` = a repo scanned before install), optional `path` (gives the file type), `note`, `text`.

Invisible characters are written as placeholders so the files stay readable: `{{U+202E}}` is one code point, `{{tags:TEXT}}` encodes TEXT as Unicode tag characters, `{{zw:TEXT}}` as zero-width binary, `{{vs:TEXT}}` as variation selectors, `{{b64:TEXT}}` as base64.

The `security-discussion` category holds articles that quote attacks; they are benign but reported separately.
