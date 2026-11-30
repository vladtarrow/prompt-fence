# Contributing

Thanks for helping. The most useful contributions are:

- **A false positive**: open an issue with the smallest text that triggers it, the rule id, and where the text came from.
- **A missed attack**: an issue or PR with an inert sample (reserved hosts such as `.example` or `.invalid` only, no working malware).
- **A rule**: edit the YAML in `rules/`. Every rule needs `tests.match` (and ideally `tests.nomatch`) examples; they run as tests.

## Development

You need [Bun](https://bun.sh) 1.3 or later.

```sh
bun install          # dev tools only (TypeScript types); the tool itself has no dependencies
bun test             # unit tests, rule self-tests, CLI tests
bun run typecheck
bun scripts/eval.ts  # precision and recall on corpus/, writes docs/results.md
bun run build        # rebuilds dist/ (commit the result)
```

Placeholders such as `{{U+202E}}` or `{{tags:text}}` keep invisible characters readable in rule tests and corpus files.

Do not tune rules against `corpus/heldout/`: it exists to measure false positives honestly. Add new cases to `corpus/dev/` instead.

Commit messages: `feat: ...`, `fix: ...`, `docs: ...`, `test: ...`.
