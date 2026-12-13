# Changelog

## 1.0.0

- **Self-contained skill package (`skills/contexo/` + `npm run pack:agensi`):** Bundled `mcp-config.json` and `SETUP.md` alongside `SKILL.md` with automatic `npx -y @maheedhar132/contexo` zero-MCP fallback so agents installing Contexo from skill marketplaces (Agensi.io, Claude Code, Agent Plugins 1.0) work out of the box even before local MCP wiring.
- **Environment diagnostics (`contexo doctor`):** Verifies Node 22+ runtime, SQLite store health, active Git repository, detected harnesses, pricing table overrides, daily spend caps, and available CLI compression providers.
- **v1.0.0 milestone verification:** Synchronized all 4 ecosystem manifests (`package.json`, `plugin.json`, `.claude-plugin/plugin.json`, `gemini-extension.json`) to `1.0.0` with 39 passing unit/integration/benchmark tests and 0 `npm audit` vulnerabilities.

## 0.7.0

- **Automatic secret redaction (`src/redact.ts`):** Enabled by default across `save`, `import`, `hook`, `handoff`, and MCP `save_context` / `write_handoff` (`--no-redact` / `redact: false` to opt out). Strips Anthropic/OpenAI/Gemini/Stripe/AWS/GitHub/Slack keys, PEM private keys, JWTs, Bearer tokens, DB URL passwords, and `.env` secrets before SQLite storage or file write.
- **Exact metering & hard budget cap proxy (`contexo proxy`):** Local HTTP proxy (`ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL`) that meters exact provider-reported tokens across JSON and SSE streaming calls, prices cached vs. uncached tokens, and enforces daily caps deterministically via HTTP `429` (`contexo_budget_exceeded`) and wrapped-process termination (`contexo proxy -- <cmd>`).
- **Brief-quality eval suite (`contexo eval`):** Reproducible multi-hop benchmark scoring section compliance, cumulative Dead-end retention, superseded Decision reconciliation, token reduction, and secret leak rate (`0` leaks).

## 0.6.0

- **Zero-touch native transcript importers (`contexo import` / `contexo save --auto`):** Auto-discovers and parses native session transcripts from Claude Code (`~/.claude/projects`), Codex CLI (`~/.codex/sessions`), and Gemini CLI (`~/.gemini`) with zero copy-paste.
- **Git-grounded briefs & project-scoped sessions:** Automatically attaches Git branch, `HEAD` SHA, modified files (`git status`), and `git diff --stat` ground truth on save/import, and filters `contexo sessions` / `list_sessions` to the current repository by default (`--all` / `all_projects: true` for machine-wide view).
- **Staleness checks, brief token budgets & `contexo clear`:** Warns when Git `HEAD` or branch has moved or a session is stale, enforces configurable brief token budgets (`--max-tokens`), and adds `contexo clear` to remove handoff blocks cleanly when a task ships.
- **Provider-neutral terminal compression:** `contexo handoff` now supports `anthropic`, `openai`, `gemini`, and local `ollama` (`--provider ollama`, zero API key) in addition to zero-key MCP agent self-compression.

## 0.5.0

- **7 harness adapters + `AGENTS.md`-first universal handoff:** Added `copilot` (`.github/copilot-instructions.md`), `gemini` (`GEMINI.md`), `windsurf` (`.windsurf/rules/contexo.md`), and `cline` (`.clinerules/contexo.md`), plus `contexo handoff all` which writes the canonical brief once to `AGENTS.md` and bridges detected harnesses (`@AGENTS.md` for Claude/Gemini, `alwaysApply` `.mdc` for Cursor).
- **Local gitignored handoff mode (`--local`):** Stores the full brief in self-gitignored `.contexo/handoff.md` and writes lightweight bridge pointers into harness configs so personal session briefs don't pollute tracked files.
- **Native plugin hooks, slash commands & Gemini extension:** Bundled Claude Code `PreCompact` and `SessionEnd` hooks (`hooks/hooks.json` with `CONTEXO_DISABLE_HOOKS=1` opt-out), `/contexo:handoff` and `/contexo:resume` slash commands (`commands/`), and `gemini-extension.json`.
- **Modernized MCP server:** Migrated to `McpServer` with single-source Zod schemas, tool annotations (`readOnlyHint` / `destructiveHint`), MCP prompts (`handoff-to`, `resume-session`), `contexo://sessions/latest` resource, and client workspace `roots` boundary enforcement.

## 0.4.1

- **Budget enforcement hardening:** Fixed a `UNIQUE constraint failed: runs.id` crash when multiple cost lines landed in the same millisecond, separated cumulative totals (`Total cost: $X.XX`) from per-turn costs so spend is never double-counted, ignored non-cost `$` figures in program output, and corrected the unset-budget CLI hint.
- **Lifecycle hook & stdin support:** `contexo save --file -` now reads `stdin`, and new `contexo hook` parses Claude Code `PreCompact` / `SessionEnd` hook JSON payloads (`transcript_path`) without blocking the harness.
- **Cursor `.mdc` auto-loading:** `.cursor/rules/contexo.mdc` now includes `alwaysApply: true` YAML frontmatter outside the Contexo markers so Cursor loads handoffs automatically.
- **Pricing & model resilience:** Added versioned `src/pricing.json` (Claude 4.5/4.6, GPT-4.1/4o/5/o3/o4-mini, Gemini 2.5 Pro/Flash) with `~/.contexo/pricing.json` override support and safe fallback warnings for unknown model IDs.
- **Session prefix & stats accuracy:** Unified prefix resolution with ambiguity detection, clamped `tokensSaved >= 0`, suppressed `(-0.0%)` on `--skip-compression`, upgraded dependencies (`npm audit` = 0 vulnerabilities), and added multi-OS Node 22/24 CI.
