# Contexo

**Portable AI context and cost control across every AI coding harness.**

Stop re-explaining your codebase every time you switch tools or hit a subscription window limit. Contexo captures your session in one harness (**Claude Code, Codex, Cursor, GitHub Copilot, Gemini CLI, Windsurf, Cline…**) and hands it off to every other harness in a single command — distilled into a structured brief with cumulative **Dead ends**, automatic **secret redaction**, and **Git ground truth**, so the next session starts immediately without repeating failed approaches.

<p align="center">
  <img src="assets/contexo-handoff.gif" alt="Contexo v1.0.0 importing a Claude Code transcript with Git ground truth and handing off across every detected harness via AGENTS.md and bridges" width="820">
</p>

**Zero copy-paste.** `contexo import` discovers your latest local transcript, redacts API keys & passwords automatically, attaches live Git branch/`HEAD`/diff state, compresses it (**-83.7% median token reduction** on our golden multi-hop eval suite), and writes `AGENTS.md` plus native bridges (`@AGENTS.md` in `CLAUDE.md`/`GEMINI.md`, `alwaysApply: true` in `.cursor/rules/contexo.mdc`).

<p align="center">
  <img src="assets/contexo-budget-cap.gif" alt="Contexo v1.0.0 enforcing a hard $5.00 daily spend cap on a wrapped agent process" width="820">
</p>

**Hard daily spend caps that actually hold.** Use `contexo proxy` (local HTTP API proxy for exact provider-reported token & SSE metering) or `contexo run` (process supervisor) so runaway loops never turn into a $200 surprise.

---

## Install

```bash
npm i -g @maheedhar132/contexo
# or run on demand without installing
npx -y @maheedhar132/contexo --help
```

Requires **Node.js 22+**. 100% local, Apache-2.0 open source, backed by SQLite at `~/.contexo` — no account required.

## 60-second tour

```bash
# 0. Check environment, SQLite store, and detected harnesses
contexo doctor

# 1. Zero-touch import of your latest local Claude Code / Codex / Gemini transcript (+ Git state & redaction)
contexo import

# 2. Or save from a file, inline text, or stdin
contexo save --file ./notes.md --name "auth refactor"

# 3. Inspect sessions for the current repo (--all for machine-wide)
contexo sessions

# 4. Hand off everywhere (AGENTS.md-first + native bridges), or target one harness
contexo handoff all
# Add --local to keep the full brief in gitignored .contexo/handoff.md instead of tracked files:
contexo handoff all --local

# 5. Preflight prompt cost across 18 Claude, OpenAI, and Gemini models
echo "Refactor this module to use zod v4" | contexo estimate --all

# 6. Enforce an exact daily USD cap via Contexo's local API metering proxy (or contexo run)
contexo budget set 5.00
contexo proxy -- claude "fix the failing integration tests"

# 7. Run the brief-quality benchmark, inspect local savings, and clean up blocks when done
contexo eval
contexo stats
contexo clear
```

---

## What Contexo v1.0 delivers

- **Universal cross-harness handoff (`AGENTS.md`-first + 7 adapters).** First-class targets: `claude-code` (`CLAUDE.md`), `codex` (`AGENTS.md`), `cursor` (`.cursor/rules/contexo.mdc` with `alwaysApply: true` or `.cursorrules`), `copilot` (`.github/copilot-instructions.md`), `gemini` (`GEMINI.md`), `windsurf` (`.windsurf/rules/contexo.md`), and `cline` (`.clinerules/contexo.md`). `contexo handoff all` writes the canonical brief once to `AGENTS.md` (read natively by 15+ agents) and writes lightweight bridges into every other detected harness.
- **Zero-touch capture via hooks & importers.** Bundled Claude Code `PreCompact` and `SessionEnd` plugin hooks save transcripts automatically right before compaction discards raw turns, while `contexo import` (`contexo save --auto`) parses local JSONL/JSON logs from `~/.claude/projects`, `~/.codex/sessions`, and `~/.gemini`.
- **Cumulative Dead ends & diff-aware reconciliation.** Every brief separates `# Decisions` (reconciled across `contexo save --continues <id>` hops so reversed choices aren't repeated) from `# Dead ends` (strictly cumulative across every hop so the next agent never re-attempts a failed approach).
- **Automatic secret redaction.** Enabled by default across `save`, `import`, `hook`, `handoff`, and MCP tools (`--no-redact` to opt out). Strips Anthropic/OpenAI/Gemini/Stripe/AWS/GitHub/Slack keys, PEM private keys, JWTs, Bearer tokens, DB URL passwords, and `.env` secrets before anything touches SQLite or disk.
- **Git-grounded & project-scoped.** Automatically attaches active Git branch, `HEAD` SHA, modified files (`git status`), and `git diff --stat`. `contexo sessions` scopes to the current repository by default and warns when `HEAD` or branch moves.
- **Gitignored `--local` mode.** Pass `--local` (or `local: true` in MCP) to store the full brief inside self-gitignored `.contexo/handoff.md` and keep tracked team instruction files clean.
- **Exact local API metering proxy (`contexo proxy`).** Routes `ANTHROPIC_BASE_URL` and `OPENAI_BASE_URL` through an ephemeral local proxy that meters exact provider-reported tokens across JSON and SSE streaming responses and blocks requests with HTTP `429` the instant your daily cap is reached.

---

## Measured benchmark (`contexo eval`)

Reproduce locally anytime with `npx -y @maheedhar132/contexo eval` (or `--live` against your own LLM key):

| Multi-hop scenario | Raw → Brief tokens | Payload reduction | Dead-end retention | Decision accuracy | Secret leaks |
|---|---:|---:|---:|---:|---:|
| `edge-jwt-3hop` (Claude → Codex → Cursor) | `1,230 → 203` | `-83.5%` | `100%` | `100%` | `0` |
| `rate-limiter-race` (Codex → Gemini) | `1,203 → 177` | `-85.3%` | `100%` | `100%` | `0` |
| `webhook-idempotency` (Claude → Copilot) | `1,154 → 188` | `-83.7%` | `100%` | `100%` | `0` |
| **Suite summary** | — | **`-83.7%` median** | **`100.0%`** | **`100.0%`** | **`0`** |

---

## Architecture

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Claude Code  Codex CLI  Cursor  Copilot  Gemini CLI  Windsurf  Cline/Roo  │
└──────┬───────────┬─────────┬────────┬─────────┬──────────┬─────────┬───────┘
       │ Hooks+MCP │AGENTS.md│ .mdc   │ .github │Extension │ .windsurf│ MCP
       ▼           ▼         ▼        ▼         ▼          ▼         ▼
   ┌──────────────────────────────────────────────────────────────────────┐
   │  Contexo v1.0 CLI + MCP Server + Local Proxy (Node 22+, Apache 2.0)  │
   │  • local SQLite store (~/.contexo, repo-scoped) + secret redactor    │
   │  • native transcript importers + Git ground-truth snapshots          │
   │  • AGENTS.md-first bridges + self-gitignored .contexo/handoff.md     │
   │  • zero-key MCP self-compression + multi-provider CLI fallback       │
   │  • exact HTTP/SSE metering proxy (contexo proxy) + process cap (run) │
   └──────────────────────────────────────────────────────────────────────┘
```

---

## Install as a Plugin, Extension, or Skill

Contexo launches via `npx`, so each harness's plugin manager or skill loader can run it without manual global installs.

### Claude Code Plugin (`.claude-plugin/`)
Installs MCP tools, the `contexo` skill, `PreCompact`/`SessionEnd` lifecycle hooks, and `/contexo:handoff` + `/contexo:resume` slash commands:

```text
/plugin marketplace add maheedhar132/Contexo
/plugin install contexo
```

### Gemini CLI Extension (`gemini-extension.json`)

```bash
gemini extensions install https://github.com/maheedhar132/Contexo
```

### Skill Marketplaces (Agensi.io & Agent Plugins 1.0)
`skills/contexo/` ships as a self-contained skill package ([`SKILL.md`](skills/contexo/SKILL.md) + [`mcp-config.json`](skills/contexo/mcp-config.json) + [`SETUP.md`](skills/contexo/SETUP.md)). Even before local MCP is wired, the skill teaches any agent to execute handoffs seamlessly via `npx -y @maheedhar132/contexo`. Build a clean `.zip` bundle with `npm run pack:agensi`.

### Manual MCP Config (Cursor, Claude Code, Codex, Copilot, Windsurf, Cline)

```json
{
  "mcpServers": {
    "contexo": {
      "command": "npx",
      "args": ["-y", "@maheedhar132/contexo", "mcp"]
    }
  }
}
```

### What the MCP Server Exposes

- **5 tools** (with MCP safety annotations, automatic secret redaction, and workspace `roots` boundary enforcement):
  - `save_context` — persists raw context + Git ground truth + optional agent-authored `compressed_context` (zero extra API call).
  - `write_handoff` — writes the brief to `all` or any specific harness (`local: true` for `.contexo/handoff.md`), validating brief token budget.
  - `load_context` — loads compressed (or raw) context by ID/prefix with Git staleness warnings.
  - `list_sessions` — repo-scoped session list (`all_projects: true` for machine-wide) + `savings_summary`.
  - `estimate_cost` — input/output USD cost preflight across 18 Claude, OpenAI, and Gemini models.
- **2 MCP prompts:** `handoff-to` and `resume-session`.
- **1 MCP resource:** `contexo://sessions/latest` (`text/markdown`).

---

## Compression — Zero-Key MCP vs. Multi-Provider CLI

- **Inside an agent via MCP (default — no API key needed):** Your active coding agent compresses the session using its existing model access (`save_context` + `write_handoff`). Zero extra LLM calls.
- **From a bare terminal (`contexo handoff <target>`):** Auto-detects whichever provider you configure (or override via `--provider`):
  1. **Anthropic** (`ANTHROPIC_API_KEY`, default `claude-haiku-4-5`)
  2. **OpenAI** (`OPENAI_API_KEY`, default `gpt-4.1-mini`)
  3. **Google Gemini** (`GEMINI_API_KEY` or `GOOGLE_API_KEY`, default `gemini-2.5-flash`)
  4. **Ollama — 100% local, zero API key** (`CONTEXO_OLLAMA_MODEL=qwen2.5-coder` or `contexo handoff all --provider ollama`)

---

## Budget Enforcement — Exact Proxy vs. Output Supervisor

- **Exact provider metering (`contexo proxy`, recommended):**
  ```bash
  contexo budget set 5.00
  contexo proxy -- claude "refactor database layer"
  ```
  Routes `ANTHROPIC_BASE_URL` and `OPENAI_BASE_URL` through a local `127.0.0.1` proxy, meters exact provider-reported tokens across JSON and SSE streams, and blocks requests with HTTP `429` (`contexo_budget_exceeded`) the instant your daily cap is reached.
- **Stdout cost scanner (`contexo run`, fallback for custom wrappers):**
  ```bash
  contexo run -- my-agent-cli
  ```
  Watches stdout/stderr for cumulative (`Total cost: $X.XX`) or incremental turn cost lines and terminates the process tree at your cap.

---

## Cost Estimation

- OpenAI models use `tiktoken` (`o200k_base` / model encoding).
- Anthropic and Gemini models use `cl100k_base` offline estimation (±5–10%, marked with `~`).
- Built-in pricing lives in [`src/pricing.json`](src/pricing.json); override or add custom models anytime in `~/.contexo/pricing.json`.

## Development

```bash
git clone https://github.com/maheedhar132/Contexo.git
cd Contexo
npm install
npm run typecheck
npm test
npm run build
npm run pack:agensi
```

## License & Trademark

Licensed under [Apache 2.0](./LICENSE). "Contexo" and the Contexo logo are trademarks of the project maintainer — see [TRADEMARK.md](./TRADEMARK.md).
