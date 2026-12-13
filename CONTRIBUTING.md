# Contributing to Contexo

Contexo is a small, focused CLI and MCP plugin. PRs are welcome; keep the surface area clean and well-tested.

## What we want

- **New harness adapters & transcript importers.** Each adapter is a ~50-line file under `src/adapters/` following `src/adapters/claude-code.ts`, and transcript parsers live in `src/transcripts.ts`.
- **Pricing & tokenizer updates** in `src/pricing.json` and `src/cost.ts` as providers ship new models.
- **Test cases** for compression edge cases, transcript formats, MCP tools, and adapter round-trips.
- **Bug fixes** with a regression test.

## What we don't want (yet)

- Cloud sync, team features, hosted dashboards — those live in Contexo Cloud.
- Heavy framework dependencies. Keep startup instant under `npx`.

## Commands overview

`save`, `import`, `hook`, `sessions`, `show`, `delete`, `handoff`, `clear`, `estimate`, `stats`, `budget`, `run`, `proxy`, `eval`, `doctor`, `mcp`.

## Dev loop

```bash
npm install
npm run dev       # tsup watch
node dist/cli.js --help
npm test
npm run typecheck
npm run version:sync
```

## Style

- No comments unless the *why* is non-obvious.
- Prefer editing existing files over unnecessary abstractions.
- Match the existing kleur/commander/zod style.

## Legal

By opening a PR you agree that your contribution is licensed under Apache 2.0. Do not include code you cannot license this way.
